package main

import (
	"image"
	"image/color"
	"slices"
	"testing"

	"golang.org/x/image/colornames"
)

func TestMediaPalette(t *testing.T) {
	img := image.NewNRGBA(image.Rect(10, 15, 110, 16))
	if got := mediaPalette(img); got == nil || len(got) != 0 {
		t.Fatalf("fully transparent palette: %v", got)
	}
	for i := 0; i < 100; i++ {
		c := color.NRGBA{R: 255, A: 255}
		switch {
		case i == 0:
			c = color.NRGBA{G: 255, A: 255} // isolated noise
		case i < 30:
			c = color.NRGBA{B: 255, A: 255}
		case i < 65:
			c = color.NRGBA{R: 255, G: 255, A: 100} // lower weight despite higher pixel count
		case i >= 96:
			c = color.NRGBA{R: 255, B: 255, A: 2}
		}
		img.SetNRGBA(10+i, 15, c)
	}
	if got := mediaPalette(img); !slices.Equal(got, []string{"红色", "蓝色", "黄色"}) {
		t.Fatalf("weighted palette: %v", got)
	}
}

func TestMediaColorCategories(t *testing.T) {
	for name, want := range map[string]string{
		"red": "红色", "orange": "橙色", "gold": "黄色", "green": "绿色", "cyan": "青色", "blue": "蓝色",
		"purple": "紫色", "pink": "粉色", "saddlebrown": "棕色", "brown": "棕色", "black": "黑色", "gray": "灰色", "white": "白色",
	} {
		c := color.NRGBA(colornames.Map[name])
		if got := mediaColorName(c); got != want {
			t.Errorf("%s: got %s, want %s", name, got, want)
		}
	}
	img := image.NewRGBA(image.Rect(0, 0, 768, 512))
	names := []string{"black", "green", "blue", "red", "pink", "white"}
	for y := range 512 {
		for x := range 768 {
			img.SetRGBA(x, y, colornames.Map[names[x/128]])
		}
	}
	if got := mediaPalette(img); len(got) != 5 {
		t.Fatalf("expected five colors at most: %v", got)
	}
	for y := range 512 {
		for x := range 768 {
			img.SetRGBA(x, y, colornames.Map[names[(x+y)%2]])
		}
	}
	if got := mediaPalette(img); len(got) != 2 || !slices.Equal(got, mediaPalette(img)) {
		t.Fatalf("unstable checkerboard palette: %v", got)
	}
}

func TestSVGMetadata(t *testing.T) {
	raw := `<svg width="360px" viewBox="0 0 120 80" xmlns="http://www.w3.org/2000/svg">
	<title>天气 &amp; 风景</title><desc>海边   的夏天</desc>
	<defs><linearGradient id="g"><stop stop-color="#f00"/><stop stop-color="rgb(0, 0, 255)"/><stop stop-color="white" stop-opacity="0"/></linearGradient></defs>
	<rect width="20" height="10" fill="url(#g)" stroke="red"/>
	<g opacity="0"><circle fill="orange"/></g>
	<text fill="rgb(0% 100% 0%)">早<tspan stroke="#ff00">晨</tspan> 6:30</text>
	<text fill="#008080" stroke="black" stroke-opacity="0">海浪</text>
	<circle fill="rgba(255, 255, 0, 0.5)"/><circle fill="#ffeedd00"/>
	</svg>`
	w, h, colors, text, err := svgMetadata([]byte(raw))
	if err != nil || w != 360 || h != 240 || text != "天气 & 风景 海边 的夏天 早晨 6:30 海浪" ||
		!slices.Equal(colors, []string{"红色", "蓝色", "绿色", "青色", "黄色"}) {
		t.Fatalf("svg: %dx%d %v %q %v", w, h, colors, text, err)
	}
}

func TestSVGDimensionsAndInvalidData(t *testing.T) {
	for _, tt := range []struct {
		input string
		w, h  int
	}{
		{`<svg width="100%" height="100%" viewBox="-10,-5,200,180"/>`, 200, 180},
		{`<svg width="201" height="99.6px" viewBox="0 0 1 2"/>`, 201, 100},
		{`<svg height="50" viewBox="0 0 400 100"/>`, 200, 50},
		{`<svg width="1in" height="144pt"/>`, 96, 192},
		{`<svg><rect width="200" height="300" fill="none" stroke="invalid"/></svg>`, 0, 0},
	} {
		w, h, colors, text, err := svgMetadata([]byte(tt.input))
		if err != nil || w != tt.w || h != tt.h || colors == nil || len(colors) != 0 || text != "" {
			t.Errorf("%s: %dx%d %v %q %v", tt.input, w, h, colors, text, err)
		}
	}
	for _, raw := range []string{"", "<svg>", "<html/>", "<svg/><svg/>"} {
		if _, _, _, _, err := svgMetadata([]byte(raw)); err == nil {
			t.Errorf("accepted %q", raw)
		}
	}
}
