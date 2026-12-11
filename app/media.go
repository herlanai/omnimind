package main

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/base64"
	"errors"
	"image"
	"image/png"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"path"
	"regexp"
	"strings"
	"time"

	_ "golang.org/x/image/webp"
	_ "image/gif"
)

const mediaSchema = `CREATE TABLE IF NOT EXISTS project_media (
	project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
	url TEXT NOT NULL,
	name TEXT NOT NULL,
	PRIMARY KEY (project_id, url)
);`

var localMedia = regexp.MustCompile(`/generated-media/[a-f0-9]{24}\.(?:png|jpeg|svg)`)

type material struct {
	URL  string `json:"url"`
	Name string `json:"name"`
}

type mediaRequest struct {
	Project  string `json:"project"`
	Name     string `json:"name"`
	Content  string `json:"content"`
	URL      string `json:"url"`
	Transfer string `json:"transfer"`
}

func putMaterial(tx *sql.Tx, project string, item material) error {
	_, err := tx.Exec(`INSERT OR IGNORE INTO project_media(project_id,url,name) VALUES(?,?,?)`, project, item.URL, item.Name)
	return err
}

func (s *Store) registerMaterial(project string, item material) error {
	return s.transaction(func(tx *sql.Tx) error { return putMaterial(tx, project, item) })
}

func (s *Store) listMedia(ctx context.Context, in mediaRequest) ([]material, error) {
	media := []material{}
	db, err := s.database()
	if err != nil {
		return nil, err
	}
	rows, err := db.QueryContext(ctx, `SELECT url,name FROM project_media WHERE project_id=? ORDER BY rowid DESC`, in.Project)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var item material
		if err := rows.Scan(&item.URL, &item.Name); err != nil {
			return nil, err
		}
		media = append(media, item)
	}
	return media, rows.Err()
}

func trackDocumentMedia(tx *sql.Tx, project string, content []byte) error {
	for _, match := range localMedia.FindAll(content, -1) {
		url := string(match)
		if err := putMaterial(tx, project, material{URL: url, Name: "作品图片"}); err != nil {
			return err
		}
	}
	return nil
}

func backfillMedia(tx *sql.Tx) error {
	rows, err := tx.Query(`SELECT project_id, content FROM documents`)
	if err != nil {
		return err
	}
	type source struct {
		project string
		content []byte
	}
	var all []source
	for rows.Next() {
		var entry source
		if err := rows.Scan(&entry.project, &entry.content); err != nil {
			rows.Close()
			return err
		}
		all = append(all, entry)
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return err
	}
	for _, entry := range all {
		if err := trackDocumentMedia(tx, entry.project, entry.content); err != nil {
			return err
		}
	}
	return nil
}

func (a *API) addMedia(ctx context.Context, in mediaRequest) (material, error) {
	if in.Transfer != "" {
		var staged mediaRequest
		if err := a.takeTransfer(in.Transfer, &staged); err != nil {
			return material{}, err
		}
		in = staged
	}
	if in.Project == "" {
		return material{}, errors.New("请先选择项目")
	}
	var data []byte
	var err error
	switch {
	case in.URL != "":
		data, err = fetchPublicImage(ctx, in.URL)
		if in.Name == "" {
			if parsed, parseErr := url.Parse(in.URL); parseErr == nil {
				in.Name = path.Base(parsed.Path)
			}
		}
	default:
		data, err = base64.StdEncoding.DecodeString(in.Content)
	}
	if err != nil {
		return material{}, err
	}
	item, err := a.store.storeMaterial(in.Name, data)
	if err != nil {
		return material{}, err
	}
	return item, a.store.registerMaterial(in.Project, item)
}

func (s *Store) storeMaterial(name string, data []byte) (material, error) {
	if len(data) == 0 || len(data) > maxGeneratedImage {
		return material{}, errors.New("图片为空或超过 24 MB")
	}
	var src string
	if prefix := bytes.TrimSpace(data); bytes.HasPrefix(prefix, []byte("<svg")) || bytes.HasPrefix(prefix, []byte("<?xml")) || strings.EqualFold(path.Ext(name), ".svg") {
		svg, err := sanitizeMaterialSVG(data)
		if err != nil {
			return material{}, err
		}
		src, err = s.writeMedia(svg, "svg")
		if err != nil {
			return material{}, err
		}
	} else {
		config, format, err := image.DecodeConfig(bytes.NewReader(data))
		if err != nil || config.Width < 1 || config.Height < 1 || int64(config.Width)*int64(config.Height) > 40_000_000 {
			return material{}, errors.New("图片格式或尺寸不受支持")
		}
		if format != "png" && format != "jpeg" {
			decoded, _, err := image.Decode(bytes.NewReader(data))
			if err != nil {
				return material{}, err
			}
			var encoded bytes.Buffer
			if err := png.Encode(&encoded, decoded); err != nil {
				return material{}, err
			}
			data = encoded.Bytes()
		}
		src, err = s.saveImage(data)
		if err != nil {
			return material{}, err
		}
	}
	name = strings.TrimSpace(name)
	if name == "" || name == "." || name == "/" {
		name = "导入图片"
	}
	if runes := []rune(name); len(runes) > 180 {
		name = string(runes[:180])
	}
	return material{URL: src, Name: name}, nil
}

func publicImageAddress(ip netip.Addr) bool {
	ip = ip.Unmap()
	return ip.IsGlobalUnicast() && !ip.IsPrivate() && !ip.IsLoopback() && !ip.IsLinkLocalUnicast() &&
		!netip.MustParsePrefix("100.64.0.0/10").Contains(ip) && !netip.MustParsePrefix("192.0.0.0/24").Contains(ip) &&
		!netip.MustParsePrefix("64:ff9b::/96").Contains(ip) && !netip.MustParsePrefix("64:ff9b:1::/48").Contains(ip) &&
		!netip.MustParsePrefix("2002::/16").Contains(ip)
}

func fetchPublicImage(ctx context.Context, address string) ([]byte, error) {
	check := func(u *url.URL) bool {
		return (u.Scheme == "https" || u.Scheme == "http") && u.User == nil && u.Hostname() != ""
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil || !check(req.URL) {
		return nil, errors.New("请输入有效的 HTTP 或 HTTPS 图片地址")
	}
	dialer := net.Dialer{Timeout: 4 * time.Second}
	transport := &http.Transport{DisableKeepAlives: true, DialContext: func(ctx context.Context, network, address string) (net.Conn, error) {
		host, port, err := net.SplitHostPort(address)
		if err != nil {
			return nil, err
		}
		if port != "80" && port != "443" {
			return nil, errors.New("图片地址须使用标准 HTTP 端口")
		}
		ips, err := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
		if err != nil {
			return nil, err
		}
		for _, ip := range ips {
			if publicImageAddress(ip) {
				if connection, err := dialer.DialContext(ctx, network, net.JoinHostPort(ip.String(), port)); err == nil {
					return connection, nil
				}
			}
		}
		return nil, errors.New("图片地址无法访问或不是公网地址")
	}}
	client := &http.Client{Transport: transport, Timeout: 8 * time.Second, CheckRedirect: func(r *http.Request, via []*http.Request) error {
		if len(via) >= 4 || !check(r.URL) {
			return errors.New("图片地址重定向无效")
		}
		return nil
	}}
	response, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return nil, errors.New("图片服务器返回了错误")
	}
	data, err := io.ReadAll(io.LimitReader(response.Body, maxGeneratedImage+1))
	if len(data) > maxGeneratedImage {
		return nil, errors.New("图片超过 24 MB")
	}
	return data, err
}
