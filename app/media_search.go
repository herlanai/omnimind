package main

import (
	"context"
	"errors"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"

	"golang.org/x/text/unicode/norm"
)

// An empty project is the workspace-wide view. Agent tools continue to call
// listMedia with a specific project and never receive OCR or other projects.
type mediaSearch struct {
	Project string `json:"project"`
	Query   string `json:"query"`
	Offset  int    `json:"offset"`
}

type mediaResults struct {
	Items    []sharedMaterial `json:"items"`
	Pending  int              `json:"pending"`
	More     bool             `json:"more"`
	PageSize int              `json:"pageSize"`
}

var mediaSize = regexp.MustCompile(`^(\d{1,7})[x×*](\d{1,7})(?:px)?$`)
var sizeSeparator = regexp.MustCompile(`(\d)\s*[x×*]\s*(\d)`)
var colorAliases = map[string]string{
	"red": "红色", "orange": "橙色", "yellow": "黄色", "green": "绿色", "cyan": "青色", "blue": "蓝色",
	"purple": "紫色", "pink": "粉色", "brown": "棕色", "black": "黑色", "gray": "灰色", "grey": "灰色", "white": "白色",
}

const mediaPageSize = 80

func (s *Store) searchMedia(ctx context.Context, in mediaSearch) (mediaResults, error) {
	out := mediaResults{Items: []sharedMaterial{}, PageSize: mediaPageSize}
	query := strings.ToLower(norm.NFKC.String(in.Query))
	terms := strings.Fields(sizeSeparator.ReplaceAllString(query, "${1}x${2}"))
	if utf8.RuneCountInString(query) > 256 || len(terms) > 20 || in.Offset < 0 || strings.ContainsRune(query, 0) {
		return out, errors.New("请缩短搜索内容")
	}
	db, err := s.database()
	if err != nil {
		return out, err
	}
	err = db.QueryRowContext(ctx, `SELECT count(*) FROM media.media_index i WHERE state='pending'
		AND (?='' OR EXISTS (SELECT 1 FROM media.project_media WHERE url=i.url AND project_id=?))`, in.Project, in.Project).Scan(&out.Pending)
	if err != nil {
		return out, err
	}

	// Group before pagination, so any source name can match without losing its
	// other associations, and the same image never straddles two pages.
	where := []string{"(?='' OR m.project_id=?)"}
	args := []any{in.Project, in.Project}
	var having []string
	var searchArgs []any
	for _, term := range terms {
		if alias, ok := colorAliases[term]; ok {
			term = alias
		}
		if size := mediaSize.FindStringSubmatch(term); size != nil {
			w, _ := strconv.Atoi(size[1])
			h, _ := strconv.Atoi(size[2])
			where = append(where, "i.width=? AND i.height=?")
			args = append(args, w, h)
			continue
		}
		switch term {
		case "png", "jpeg", "jpg", "svg", "webp", "gif":
			if term == "jpg" {
				term = "jpeg"
			}
			where = append(where, "i.format=?")
			args = append(args, strings.ToUpper(term))
		case "横图", "横版", "横向", "landscape":
			where = append(where, "i.width>i.height AND i.height>0")
		case "竖图", "竖版", "竖向", "portrait":
			where = append(where, "i.height>i.width AND i.width>0")
		case "方图", "方形", "正方形", "square":
			where = append(where, "i.width=i.height AND i.width>0")
		case "红色", "橙色", "黄色", "绿色", "青色", "蓝色", "紫色", "粉色", "棕色", "黑色", "灰色", "白色":
			where = append(where, "instr(i.colors,?)>0")
			args = append(args, term)
		default:
			// Trigrams support arbitrary substrings including CJK. Short terms
			// don't produce trigrams, so search them literally.
			ocr := "SELECT rowid FROM media.media_ocr WHERE instr(words,?)>0"
			word := term
			if utf8.RuneCountInString(term) >= 3 {
				ocr = "SELECT rowid FROM media.media_ocr WHERE media_ocr MATCH ?"
				word = `"` + strings.ReplaceAll(term, `"`, `""`) + `"`
			}
			having = append(having, `(instr(lower(group_concat(m.name||' '||p.name)),?)>0 OR i.id IN (`+ocr+`))`)
			searchArgs = append(searchArgs, term, word)
		}
	}
	clause := strings.Join(where, " AND ") + " GROUP BY m.url"
	if len(having) > 0 {
		clause += " HAVING " + strings.Join(having, " AND ")
	}
	args = append(args, searchArgs...)
	args = append(args, mediaPageSize+1, in.Offset, in.Project, in.Project)
	rows, err := db.QueryContext(ctx, `WITH matches AS (
		SELECT m.url, max(m.rowid) AS recent FROM media.project_media m
		JOIN projects p ON m.project_id=p.id JOIN media.media_index i ON i.url=m.url
		WHERE `+clause+` ORDER BY recent DESC LIMIT ? OFFSET ?
	)
	SELECT m.url,m.project_id,p.name,m.name,i.width,i.height,i.format,i.colors,i.state
	FROM matches x JOIN media.project_media m ON x.url=m.url JOIN projects p ON p.id=m.project_id
	JOIN media.media_index i ON i.url=x.url WHERE (?='' OR m.project_id=?)
	ORDER BY x.recent DESC,m.rowid DESC`, args...)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var item sharedMaterial
		var source mediaSource
		var colors string
		if err := rows.Scan(&item.URL, &source.Project, &source.ProjectName, &source.Name, &item.Width, &item.Height, &item.Format, &colors, &item.State); err != nil {
			return out, err
		}
		n := len(out.Items)
		if n == 0 || out.Items[n-1].URL != item.URL {
			if n == mediaPageSize {
				out.More = true
				break
			}
			item.Name = source.Name
			item.Colors = strings.Fields(colors)
			out.Items = append(out.Items, item)
		}
		result := &out.Items[len(out.Items)-1]
		if genericMediaName(result.Name) && !genericMediaName(source.Name) {
			result.Name = source.Name
		}
		result.Sources = append(result.Sources, source)
	}
	return out, rows.Err()
}

func genericMediaName(name string) bool {
	switch strings.TrimSpace(name) {
	case "", "作品图片", "导入图片":
		return true
	}
	return false
}
