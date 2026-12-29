//go:build darwin

package main

import (
	"image"
	"image/color"
	"image/draw"
	"image/jpeg"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"golang.org/x/image/font"
	"golang.org/x/image/font/opentype"
	"golang.org/x/image/math/fixed"
)

func TestMediaOCRRejectsInvalidPath(t *testing.T) {
	for _, path := range []string{"relative.png", "/tmp/foo\x00.jpg"} {
		if _, err := recognizeMediaText(path); err == nil {
			t.Fatalf("accepted invalid image path %q", path)
		}
	}
}

// OMNIMIND_TEST_VISION=1 CGO_ENABLED=0 go test ./app -run TestMediaOCRVision
// Requires macOS model access. No personal media or network service is used.
func TestMediaOCRVision(t *testing.T) {
	if os.Getenv("OMNIMIND_TEST_VISION") != "1" {
		t.Skip("set OMNIMIND_TEST_VISION=1 to run the on-device Vision integration test")
	}
	file, err := os.Open("/System/Library/Fonts/Supplemental/Songti.ttc")
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	fonts, err := opentype.ParseCollectionReaderAt(file)
	if err != nil {
		t.Fatal(err)
	}
	f, err := fonts.Font(1)
	if err != nil {
		t.Fatal(err)
	}
	face, err := opentype.NewFace(f, &opentype.FaceOptions{Size: 60, DPI: 72})
	if err != nil {
		t.Fatal(err)
	}
	defer face.Close()
	img := image.NewRGBA(image.Rect(0, 0, 1200, 360))
	draw.Draw(img, img.Bounds(), image.NewUniform(color.White), image.Point{}, draw.Src)
	d := font.Drawer{Dst: img, Src: image.NewUniform(color.Black), Face: face}
	for i, line := range []string{"简体中文 图片文字识别", "繁體中文 圖片文字識別", "Creative Studio 2026"} {
		d.Dot = fixed.P(48, 96+i*96)
		d.DrawString(line)
	}
	blank := image.NewRGBA(image.Rect(0, 0, 800, 300))
	draw.Draw(blank, blank.Bounds(), image.White, image.Point{}, draw.Src)
	wide := image.NewRGBA(image.Rect(0, 0, 3600, 480))
	draw.Draw(wide, wide.Bounds(), image.White, image.Point{}, draw.Src)
	draw.Draw(wide, img.Bounds(), img, image.Point{}, draw.Src)
	for _, tc := range []struct {
		name, ext string
		image     image.Image
	}{
		{"png", "png", img},
		{"jpeg", "jpeg", img},
		{"wide", "jpeg", wide},
		{"blank", "png", blank},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			path := filepath.Join(t.TempDir(), "本地 识别."+tc.ext)
			out, err := os.Create(path)
			if err != nil {
				t.Fatal(err)
			}
			if tc.ext == "png" {
				err = png.Encode(out, tc.image)
			} else {
				err = jpeg.Encode(out, tc.image, &jpeg.Options{Quality: 91})
			}
			if closeErr := out.Close(); closeErr != nil {
				t.Fatal(closeErr)
			}
			if err != nil {
				t.Fatal(err)
			}
			text, err := recognizeMediaText(path)
			if err != nil {
				t.Fatal(err)
			}
			t.Logf("Vision result: %q", text)
			if tc.name == "blank" {
				if text != "" {
					t.Fatalf("unexpected OCR text on blank image: %q", text)
				}
				return
			}
			compact := strings.Join(strings.Fields(text), "")
			for _, want := range []string{"简体中文", "繁體中文", "Studio2026"} {
				if !strings.Contains(compact, want) {
					t.Errorf("missing %q in %q", want, text)
				}
			}
		})
	}
}
