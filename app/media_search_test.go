package main

import (
	"bytes"
	"database/sql"
	"encoding/base64"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"path/filepath"
	"slices"
	"testing"
)

func importSearchImage(t *testing.T, s *Store, name string, data []byte) material {
	t.Helper()
	item, err := (&API{store: s}).addMedia(t.Context(), mediaRequest{
		Project: "slow-notes", Name: name, Content: base64.StdEncoding.EncodeToString(data),
	})
	if err != nil {
		t.Fatal(err)
	}
	return item
}

func blueSearchPNG(t *testing.T) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 120, 70))
	draw.Draw(img, img.Bounds(), image.NewUniform(color.RGBA{B: 255, A: 255}), image.Point{}, draw.Src)
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestMediaSearchSQLite(t *testing.T) {
	ctx := t.Context()
	s := &Store{root: t.TempDir()}
	defer s.close()
	pic := importSearchImage(t, s, "Portrait-封面.png", blueSearchPNG(t))
	vector := importSearchImage(t, s, "插画.svg", []byte(`<svg viewBox="0 0 40 60">
		<title>油纸伞</title><rect width="40" height="60" fill="#ff0000"/>
		<text>江南<tspan>烟雨</tspan></text></svg>`))
	if err := s.registerMaterial("scraps", material{URL: pic.URL, Name: "副本.png"}); err != nil {
		t.Fatal(err)
	}
	search := func(project, query string, urls ...string) mediaResults {
		t.Helper()
		got, err := s.searchMedia(ctx, mediaSearch{Project: project, Query: query})
		if err != nil || got.More || len(got.Items) != len(urls) {
			t.Fatalf("search %q/%q: want %v, got %+v %v", project, query, urls, got, err)
		}
		for i, url := range urls {
			if got.Items[i].URL != url {
				t.Fatalf("search %q/%q: want %v, got %+v", project, query, urls, got.Items)
			}
		}
		return got
	}
	if search("", "", pic.URL, vector.URL).Pending != 2 || search("scraps", "", pic.URL).Pending != 1 {
		t.Fatal("pending images should be distinct and scoped to the project")
	}
	const ocrText = "城 市\n漫 步  OceanView ２０２６"
	calls := 0
	recognize := func(path string) (string, error) {
		calls++
		if filepath.Base(path) != filepath.Base(pic.URL) {
			t.Errorf("unexpected OCR target %s", path)
		}
		return ocrText, nil
	}
	for i := 0; i < 3; i++ {
		if ok, err := s.indexNextMedia(ctx, recognize); err != nil || ok != (i < 2) {
			t.Fatalf("index step %d: %v, %v", i, ok, err)
		}
	}
	if calls != 1 {
		t.Fatalf("expected one OCR run, got %d", calls)
	}
	got := search("", "蓝色 PNG 120×70", pic.URL)
	item := got.Items[0]
	if got.Pending != 0 || item.State != "ready" || item.Width != 120 || item.Height != 70 || item.Format != "PNG" ||
		!slices.Equal(item.Colors, []string{"蓝色"}) || len(item.Sources) != 2 || item.Name != "副本.png" {
		t.Fatalf("incomplete metadata: %+v", got)
	}
	for _, q := range []string{"城", "城市", "城市漫步", "oCEANview", "城市 2026", "蓝色 城市漫步", "blue 120 X 70px landscape", "png 横图", "灵感手记", "pORTRAIT-封面", "副本.png"} {
		search("", q, pic.URL)
	}
	for _, q := range []string{"红色 SVG 竖图", "40*60", "江南烟雨", "油纸伞", "插画", "portrait"} {
		search("", q, vector.URL)
	}
	for _, q := range []string{"红色 PNG", "蓝色 SVG", "70×120", "JPG", "方图", "不存在的文字", "城 OR 伞"} {
		search("", q)
	}
	search("slow-notes", "副本")
	search("scraps", "江南烟雨")
	scoped := search("slow-notes", "城市", pic.URL)
	if len(scoped.Items[0].Sources) != 1 || scoped.Items[0].Name != pic.Name {
		t.Fatalf("leaked another project's metadata: %+v", scoped)
	}
	s.close()
	if search("", "城市漫步 SVG").Pending != 0 {
		t.Fatal("finished index was lost on restart")
	}
	search("", "城市漫步 蓝色", pic.URL)
	search("", "江南烟雨", vector.URL)
	raw, err := s.mediaText(ctx, struct {
		URL string `json:"url"`
	}{pic.URL})
	if err != nil || raw != ocrText {
		t.Fatalf("original OCR text not preserved: %q %v", raw, err)
	}

	for _, project := range []string{"scraps", "slow-notes"} {
		if removed, err := s.deleteMedia(ctx, deleteMediaRequest{Project: project, URL: pic.URL}); err != nil || !removed {
			t.Fatalf("remove: %v %v", removed, err)
		}
		search(project, "城市")
		if project == "scraps" {
			search("", "城市漫步", pic.URL)
			search("", "副本")
		}
	}
	s.close()
	search("", "城市漫步")
	search("", "城市")
	search("", "", vector.URL)
	db, err := s.database()
	if err != nil {
		t.Fatal(err)
	}
	var count int
	if err := db.QueryRow("SELECT count(*) FROM media.media_ocr WHERE media_ocr MATCH ?", "城市漫步").Scan(&count); err != nil || count != 0 {
		t.Fatalf("orphaned full-text record: %d %v", count, err)
	}
}

func TestMediaSearchPagination(t *testing.T) {
	ctx := t.Context()
	s := &Store{root: t.TempDir()}
	defer s.close()
	url := func(i int) string { return fmt.Sprintf("/generated-media/%024x.png", i) }
	if err := s.transaction(func(tx *sql.Tx) error {
		for i := 0; i <= mediaPageSize; i++ {
			if err := putMaterial(tx, "slow-notes", material{URL: url(i), Name: "相册"}); err != nil {
				return err
			}
		}
		return putMaterial(tx, "scraps", material{URL: url(1), Name: "副本"})
	}); err != nil {
		t.Fatal(err)
	}
	first, err := s.searchMedia(ctx, mediaSearch{Query: "相册"})
	if err != nil || len(first.Items) != mediaPageSize || !first.More || first.Items[0].URL != url(1) || len(first.Items[0].Sources) != 2 {
		t.Fatalf("first page: %d items, more=%v, err=%v", len(first.Items), first.More, err)
	}
	last, err := s.searchMedia(ctx, mediaSearch{Query: "相册", Offset: len(first.Items)})
	if err != nil || len(last.Items) != 1 || last.Items[0].URL != url(0) || last.More {
		t.Fatalf("last page: %+v, %v", last, err)
	}
}

func TestMediaSearchOCRFailureAndRetry(t *testing.T) {
	ctx := t.Context()
	s := &Store{root: t.TempDir()}
	defer s.close()
	pic := importSearchImage(t, s, "封面.png", blueSearchPNG(t))
	if ok, err := s.indexNextMedia(ctx, func(string) (string, error) { return "", errors.New("OCR unavailable") }); err != nil || !ok {
		t.Fatalf("index: %v %v", ok, err)
	}
	result, err := s.searchMedia(ctx, mediaSearch{Query: "蓝色 PNG"})
	if err != nil || len(result.Items) != 1 || result.Items[0].State != "partial" || result.Pending != 0 {
		t.Fatalf("image metadata lost on OCR failure: %+v %v", result, err)
	}
	s.close()
	if ok, err := s.indexNextMedia(ctx, func(string) (string, error) { return "本地重新识别", nil }); err != nil || !ok {
		t.Fatalf("retry: %v %v", ok, err)
	}
	result, err = s.searchMedia(ctx, mediaSearch{Query: "本地重新识别"})
	if err != nil || len(result.Items) != 1 || result.Items[0].State != "ready" || result.Items[0].URL != pic.URL {
		t.Fatalf("retry did not persist searchable text: %+v %v", result, err)
	}
}
