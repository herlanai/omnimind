package main

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/base64"
	"errors"
	"fmt"
	"html"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/herlanai/omnigo"
	"github.com/yuin/goldmark"
	"github.com/yuin/goldmark/ast"
	"github.com/yuin/goldmark/text"
)

type markdownImport struct {
	Project  string   `json:"project"`
	Document Document `json:"document"`
	Warnings []string `json:"warnings"`
}

var markdownDestination = regexp.MustCompile(`(?m)(?:` + "`+[^`\r\n]+`+" + `)|(?:!\[[^\]\r\n]*\]\([ \t]*|^[ \t]{0,3}\[[^\]\r\n]+\]:[ \t]*)(<[^>\r\n]+>|(?:\\.|\([^()\r\n]*\)|[^\s()])+)`)

var htmlImageDestination = regexp.MustCompile(`(?i)<img\b[^>]*?[ \t\r\n]src[ \t]*=[ \t]*(?:"([^"]+)"|'([^']+)')`)

func isMarkdown(name string) bool {
	ext := strings.ToLower(filepath.Ext(name))
	return ext == ".md" || ext == ".markdown" || ext == ".mdown"
}

func (a *API) queueMarkdown(path string) {
	if !isMarkdown(path) {
		return
	}
	a.openMu.Lock()
	defer a.openMu.Unlock()
	if len(a.openFiles) < 20 {
		a.openFiles = append(a.openFiles, path)
	}
}

func (a *API) pendingMarkdown(ctx context.Context, in createRequest) (*markdownImport, error) {
	a.openMu.Lock()
	if len(a.openFiles) == 0 {
		a.openMu.Unlock()
		return nil, nil
	}
	file := a.openFiles[0]
	a.openFiles = a.openFiles[1:]
	a.openMu.Unlock()
	return a.store.importMarkdown(ctx, in.Project, file)
}

func (a *API) openMarkdown(_ context.Context, _ createRequest) (bool, error) {
	if a.desktop == nil {
		return false, errors.New("请在桌面应用中选择 Markdown 文件")
	}
	a.openMu.Lock()
	if a.openDialog {
		a.openMu.Unlock()
		return false, nil
	}
	a.openDialog = true
	a.openMu.Unlock()
	a.jobWorkers.Add(1)
	go func() {
		defer a.jobWorkers.Done()
		defer func() { a.openMu.Lock(); a.openDialog = false; a.openMu.Unlock() }()
		result, err := a.desktop.OpenDialog(a.agentContext, omnigo.FileDialogOptions{
			Title: "导入 Markdown", Filters: []omnigo.FileFilter{{Extensions: []string{"md", "markdown", "mdown"}}},
		})
		if err == nil && !result.Canceled && len(result.Paths) == 1 {
			a.queueMarkdown(result.Paths[0])
		}
	}()
	return true, nil
}

func (s *Store) importMarkdown(ctx context.Context, project, filename string) (*markdownImport, error) {
	if !isMarkdown(filename) {
		return nil, errors.New("请选择 Markdown 文件")
	}
	folder, err := os.OpenRoot(filepath.Dir(filename))
	if err != nil {
		return nil, err
	}
	defer folder.Close()
	raw, err := readImportFile(folder, filepath.Base(filename), 45000)
	if err != nil {
		return nil, fmt.Errorf("无法导入 Markdown：%w", err)
	}
	raw = bytes.TrimPrefix(raw, []byte{0xef, 0xbb, 0xbf})
	if !utf8.Valid(raw) {
		return nil, errors.New("请选择 UTF-8 编码的 Markdown 文件")
	}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	out := &markdownImport{Project: project, Warnings: []string{}}
	converted, items := s.collectMarkdownMedia(ctx, folder, raw, &out.Warnings)
	if len(converted) > 45000 {
		return nil, errors.New("导入后的 Markdown 超出作品长度上限")
	}
	title := []rune(strings.TrimSuffix(filepath.Base(filename), filepath.Ext(filename)))
	if len(title) > 160 {
		title = title[:160]
	}
	out.Document = Document{ID: identifier(), Title: string(title), Body: converted, Kind: "article", Theme: "editorial", Slides: []Slide{}, Messages: []Message{}, Updated: now()}
	err = s.transaction(func(tx *sql.Tx) error {
		if out.Project == "" {
			err := tx.QueryRow("SELECT id FROM projects WHERE name = ? ORDER BY rowid LIMIT 1", "导入的 Markdown").Scan(&out.Project)
			if errors.Is(err, sql.ErrNoRows) {
				out.Project = identifier()
				_, err = tx.Exec("INSERT INTO projects(id,name) VALUES(?,?)", out.Project, "导入的 Markdown")
			}
			if err != nil {
				return err
			}
		}
		for _, item := range items {
			if err := putMaterial(tx, out.Project, item); err != nil {
				return err
			}
		}
		return insertDocument(tx, out.Project, out.Document, "initial")
	})
	return out, err
}

func readImportFile(root *os.Root, name string, max int) ([]byte, error) {
	info, err := root.Stat(name)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || info.Size() > int64(max) {
		return nil, errors.New("文件类型不支持或文件过大")
	}
	f, err := root.Open(name)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	raw, err := io.ReadAll(io.LimitReader(f, int64(max)+1))
	if len(raw) > max {
		return nil, errors.New("文件过大")
	}
	return raw, err
}

func (s *Store) collectMarkdownMedia(ctx context.Context, root *os.Root, raw []byte, warnings *[]string) (string, []material) {
	document := goldmark.DefaultParser().Parse(text.NewReader(raw))
	targets := make(map[string]string)
	var items []material
	var sources, literal [][2]int
	_ = ast.Walk(document, func(node ast.Node, entering bool) (ast.WalkStatus, error) {
		if !entering {
			return ast.WalkContinue, nil
		}
		if image, ok := node.(*ast.Image); ok {
			destination := string(image.Destination)
			if _, found := targets[destination]; !found && len(targets) < 60 {
				targets[destination] = ""
			}
		}
		captureHTML := func(start, stop int) {
			for _, match := range htmlImageDestination.FindAllSubmatchIndex(raw[start:stop], -1) {
				first, last := match[2], match[3]
				if first < 0 {
					first, last = match[4], match[5]
				}
				if len(targets) >= 60 {
					break
				}
				location := html.UnescapeString(string(raw[start+first : start+last]))
				if _, found := targets[location]; !found {
					targets[location] = ""
				}
				sources = append(sources, [2]int{start + first, start + last})
			}
		}
		if inline, ok := node.(*ast.RawHTML); ok && inline.Segments.Len() > 0 {
			captureHTML(inline.Segments.At(0).Start, inline.Segments.At(inline.Segments.Len()-1).Stop)
		}
		if block, ok := node.(*ast.HTMLBlock); ok && block.Lines().Len() > 0 {
			captureHTML(block.Lines().At(0).Start, block.Lines().At(block.Lines().Len()-1).Stop)
		}
		if node.Kind() == ast.KindFencedCodeBlock || node.Kind() == ast.KindCodeBlock {
			lines := node.Lines()
			if lines.Len() > 0 {
				literal = append(literal, [2]int{lines.At(0).Start, lines.At(lines.Len() - 1).Stop})
			}
		}
		return ast.WalkContinue, nil
	})
	for _, match := range markdownDestination.FindAllSubmatchIndex(raw, -1) {
		if match[2] < 0 {
			continue
		}
		inside := false
		for _, region := range literal {
			if match[2] >= region[0] && match[2] < region[1] {
				inside = true
				break
			}
		}
		if !inside {
			sources = append(sources, [2]int{match[2], match[3]})
		}
	}
	slices.SortFunc(sources, func(a, b [2]int) int { return a[0] - b[0] })
	var out strings.Builder
	last := 0
	for _, pos := range sources {
		if pos[0] < last {
			continue
		}
		rawRef := string(raw[pos[0]:pos[1]])
		ref := html.UnescapeString(strings.TrimSuffix(strings.TrimPrefix(rawRef, "<"), ">"))
		location, found := targets[ref]
		if !found {
			continue
		}
		if location == "" {
			item, err := s.importMarkdownImage(ctx, root, ref)
			if err != nil {
				targets[ref] = ref
				label := ref
				if len([]rune(label)) > 100 {
					label = string([]rune(label)[:100]) + "…"
				}
				*warnings = append(*warnings, label)
				continue
			}
			items = append(items, item)
			targets[ref] = item.URL
			location = item.URL
		}
		if location == ref {
			continue
		}
		out.Write(raw[last:pos[0]])
		out.WriteString(location)
		last = pos[1]
	}
	out.Write(raw[last:])
	return out.String(), items
}

func (s *Store) importMarkdownImage(ctx context.Context, root *os.Root, ref string) (material, error) {
	if strings.HasPrefix(ref, "data:image/") {
		header, payload, ok := strings.Cut(ref, ",")
		if !ok {
			return material{}, errors.New("图片数据格式不正确")
		}
		name := "内嵌图片"
		if strings.HasPrefix(header, "data:image/svg+xml") {
			name += ".svg"
		}
		var data []byte
		var err error
		if strings.HasSuffix(header, ";base64") {
			data, err = base64.StdEncoding.DecodeString(payload)
		} else {
			var decoded string
			decoded, err = url.PathUnescape(payload)
			data = []byte(decoded)
		}
		if err != nil {
			return material{}, err
		}
		return s.storeMaterial(name, data)
	}
	parsed, err := url.Parse(ref)
	if err != nil {
		return material{}, err
	}
	var data []byte
	var name string
	if parsed.Scheme == "https" || parsed.Scheme == "http" {
		data, err = fetchPublicImage(ctx, ref)
		name = filepath.Base(parsed.Path)
	} else if parsed.Scheme == "" && parsed.Host == "" && filepath.IsLocal(parsed.Path) {
		data, err = readImportFile(root, filepath.FromSlash(parsed.Path), maxGeneratedImage)
		name = filepath.Base(parsed.Path)
	} else {
		return material{}, errors.New("图片不在 Markdown 目录或不是有效的网址")
	}
	if err != nil {
		return material{}, err
	}
	return s.storeMaterial(name, data)
}
