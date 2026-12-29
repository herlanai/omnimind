package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"image"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestOmniXGeneratedImageInProject(t *testing.T) {
	ctx := context.Background()
	s := &Store{root: t.TempDir()}
	defer s.close()
	project, err := s.createProject("示例")
	if err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/images/generations" || r.Header.Get("Authorization") != "Bearer image-key" {
			t.Error("unexpected Ark request")
		}
		var payload map[string]any
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
			t.Error(err)
		}
		if payload["model"] != "custom-image-model" || payload["prompt"] != "山水" || payload["response_format"] != "url" {
			t.Errorf("unexpected image request: %v", payload)
		}
		io.WriteString(w, `{"data":[{"error":{"code":"Unavailable"}},{"url":"https://example.com/image.png?token=temp"}]}`)
	}))
	defer server.Close()
	var buf bytes.Buffer
	if err := png.Encode(&buf, image.NewRGBA(image.Rect(0, 0, 2, 2))); err != nil {
		t.Fatal(err)
	}
	cfg := aiConfig{ImageKey: "image-key", aiParameters: defaults}
	cfg.ImageModel, cfg.ImageEndpoint = "custom-image-model", server.URL+"/images/generations"
	src, err := s.generateImageWithFetcher(ctx, project.ID, "山水", cfg, func(_ context.Context, url string) ([]byte, error) {
		if url != "https://example.com/image.png?token=temp" {
			t.Fatalf("unexpected download URL: %q", url)
		}
		return buf.Bytes(), nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if !localMedia.MatchString(src) || !strings.HasSuffix(src, ".png") {
		t.Fatalf("expected local PNG, got %s", src)
	}
	stored, err := os.ReadFile(filepath.Join(s.root, src))
	if err != nil || !bytes.Equal(stored, buf.Bytes()) {
		t.Fatalf("incorrect saved image: %v", err)
	}
	items, err := s.listMedia(ctx, mediaRequest{Project: project.ID})
	if err != nil || len(items) != 1 || items[0].URL != src {
		t.Fatalf("incorrect material registration: %+v, %v", items, err)
	}
}

func TestOmniXImageFailures(t *testing.T) {
	s := &Store{root: t.TempDir()}
	defer s.close()
	ctx := context.Background()
	if _, err := s.generateImage(ctx, "", "山水", aiConfig{}); err == nil || !strings.Contains(err.Error(), "API Key") {
		t.Fatalf("missing key: %v", err)
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/denied":
			w.WriteHeader(http.StatusUnauthorized)
			io.WriteString(w, `{"error":{"message":"invalid secret-key"}}`)
		case "/internal":
			io.WriteString(w, `{"data":[{"url":"http://127.0.0.1/image.png?token=secret-key"}]}`)
		default:
			t.Error("unexpected request")
		}
	}))
	defer server.Close()
	cfg := aiConfig{ImageKey: "secret-key", aiParameters: defaults}
	for path, want := range map[string]string{"/denied": "授权失败", "/internal": "下载失败"} {
		cfg.ImageEndpoint = server.URL + path
		src, err := s.generateImage(ctx, "", "山水", cfg)
		if src != "" || err == nil || !strings.Contains(err.Error(), want) || strings.Contains(err.Error(), cfg.ImageKey) || strings.Contains(err.Error(), "token=") {
			t.Errorf("%s: src=%q, err=%v", path, src, err)
		}
	}
	cancelled, cancel := context.WithCancel(ctx)
	cancel()
	if _, err := s.generateImage(cancelled, "", "山水", cfg); !errors.Is(err, context.Canceled) {
		t.Fatalf("unexpected cancellation: %v", err)
	}
}
