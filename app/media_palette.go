package main

import (
	"bytes"
	"cmp"
	"encoding/hex"
	"encoding/xml"
	"errors"
	"image"
	"image/color"
	"io"
	"math"
	"math/rand/v2"
	"slices"
	"strconv"
	"strings"

	"golang.org/x/image/colornames"
)

// Sample at most 128 cells per axis, including non-zero image origins.
func mediaPalette(img image.Image) []string {
	var palette mediaColorCounts
	b := img.Bounds()
	nx, ny := min(b.Dx(), 128), min(b.Dy(), 128)
	// Jitter within each cell to avoid sampling only one side of a repeating
	// pattern. A fixed seed keeps the same image searchable after reindexing.
	random := rand.New(rand.NewPCG(1, 2))
	for y := range ny {
		for x := range nx {
			px := b.Min.X + int((float64(x)+random.Float64())*float64(b.Dx())/float64(nx))
			py := b.Min.Y + int((float64(y)+random.Float64())*float64(b.Dy())/float64(ny))
			c := color.NRGBAModel.Convert(img.At(px, py)).(color.NRGBA)
			palette.add(c, 1)
		}
	}
	return palette.names()
}

type mediaColorCounts struct {
	weights map[string]float64
	order   []string
	total   float64
}

func (p *mediaColorCounts) add(c color.NRGBA, opacity float64) {
	weight := opacity * float64(c.A) / 255
	if weight < .06 {
		return
	}
	name := mediaColorName(c)
	if p.weights == nil {
		p.weights = make(map[string]float64)
	}
	if p.weights[name] == 0 {
		p.order = append(p.order, name)
	}
	p.weights[name] += weight
	p.total += weight
}

func (p *mediaColorCounts) names() []string {
	// Ignore specks and antialiasing fringes below 2% of the visible sample.
	colors := []string{}
	for _, name := range p.order {
		if p.weights[name] >= .02*p.total {
			colors = append(colors, name)
		}
	}
	slices.SortStableFunc(colors, func(a, b string) int {
		return cmp.Compare(p.weights[b], p.weights[a])
	})
	return colors[:min(5, len(colors))]
}

// Hue separates chromatic colors. Low chroma identifies neutrals while
// brightness distinguishes pink from red and brown from orange.
func mediaColorName(c color.NRGBA) string {
	r, g, b := float64(c.R), float64(c.G), float64(c.B)
	peak := max(r, g, b)
	chroma := peak - min(r, g, b)
	if peak < 32 {
		return "黑色"
	}
	if chroma < max(15, .10*peak) {
		if peak >= 235 {
			return "白色"
		}
		return "灰色"
	}
	var hue float64
	switch peak {
	case r:
		hue = 60 * (g - b) / chroma
	case g:
		hue = 120 + 60*(b-r)/chroma
	case b:
		hue = 240 + 60*(r-g)/chroma
	}
	if hue < 0 {
		hue += 360
	}
	switch {
	case hue < 45 && peak < 185 && (hue >= 9 || g >= 35):
		return "棕色"
	case hue >= 315 && hue < 345 || (hue >= 345 || hue < 12) && peak >= 210 && chroma < .55*peak:
		return "粉色"
	case hue < 15 || hue >= 345:
		return "红色"
	case hue < 45:
		return "橙色"
	case hue < 72:
		return "黄色"
	case hue < 163:
		return "绿色"
	case hue < 199:
		return "青色"
	case hue < 255:
		return "蓝色"
	default:
		return "紫色"
	}
}

func svgMetadata(data []byte) (width, height int, colors []string, text string, err error) {
	decoder := xml.NewDecoder(bytes.NewReader(data))
	var palette mediaColorCounts
	var content strings.Builder
	opacity := []float64{1}
	inText := 0
	started := false
	for {
		token, e := decoder.Token()
		if e == io.EOF {
			break
		}
		if e != nil {
			return 0, 0, nil, "", e
		}
		switch node := token.(type) {
		case xml.StartElement:
			if len(opacity) == 1 {
				if started || node.Name.Local != "svg" {
					return 0, 0, nil, "", errors.New("无效的 SVG 图片")
				}
				started = true
				width, height = svgDimensions(node.Attr)
			}
			switch node.Name.Local {
			case "text", "tspan", "title", "desc":
				if inText == 0 {
					content.WriteByte(' ')
				}
				inText++
			}
			// The sanitized SVG contains presentation attributes, not CSS.
			// Count each explicit paint and gradient stop without rasterizing.
			alpha := opacity[len(opacity)-1]
			fill, stroke, stop := 1.0, 1.0, 1.0
			for _, a := range node.Attr {
				switch a.Name.Local {
				case "opacity":
					alpha *= svgOpacity(a.Value)
				case "fill-opacity":
					fill = svgOpacity(a.Value)
				case "stroke-opacity":
					stroke = svgOpacity(a.Value)
				case "stop-opacity":
					stop = svgOpacity(a.Value)
				}
			}
			opacity = append(opacity, alpha)
			for _, a := range node.Attr {
				var weight float64
				switch a.Name.Local {
				case "fill":
					weight = fill
				case "stroke":
					weight = stroke
				case "stop-color":
					weight = stop
				case "color":
					weight = 1
				default:
					continue
				}
				palette.add(svgPaint(a.Value), alpha*weight)
			}
		case xml.CharData:
			if inText > 0 {
				content.Write(node)
			}
		case xml.EndElement:
			opacity = opacity[:len(opacity)-1]
			switch node.Name.Local {
			case "text", "tspan", "title", "desc":
				inText--
			}
		}
	}
	if !started {
		return 0, 0, nil, "", errors.New("无效的 SVG 图片")
	}
	return width, height, palette.names(), strings.Join(strings.Fields(content.String()), " "), nil
}

func svgNumber(s string) float64 {
	v, err := strconv.ParseFloat(strings.TrimSpace(s), 64)
	if err != nil || math.IsNaN(v) || math.IsInf(v, 0) {
		return 0
	}
	return v
}

func svgOpacity(s string) float64 {
	s = strings.TrimSpace(s)
	if v, ok := strings.CutSuffix(s, "%"); ok {
		return max(0, min(1, svgNumber(v)/100))
	}
	return max(0, min(1, svgNumber(s)))
}

// SVG absolute lengths use 96 CSS pixels per inch. Relative sizes need
// viewport context, so let the viewBox supply their intrinsic dimensions.
func svgLength(s string) float64 {
	s = strings.ToLower(strings.TrimSpace(s))
	if len(s) > 2 {
		unit := s[len(s)-2:]
		scale := map[string]float64{"px": 1, "pt": 96.0 / 72, "pc": 16, "in": 96, "cm": 96 / 2.54, "mm": 96 / 25.4}
		if factor, ok := scale[unit]; ok {
			return svgNumber(s[:len(s)-2]) * factor
		}
	}
	return svgNumber(s)
}

func svgDimensions(attrs []xml.Attr) (int, int) {
	var w, h, vw, vh float64
	for _, a := range attrs {
		switch a.Name.Local {
		case "width":
			w = svgLength(a.Value)
		case "height":
			h = svgLength(a.Value)
		case "viewBox":
			parts := strings.Fields(strings.ReplaceAll(a.Value, ",", " "))
			if len(parts) == 4 {
				vw, vh = svgNumber(parts[2]), svgNumber(parts[3])
			}
		}
	}
	if vw > 0 && vh > 0 {
		switch {
		case w <= 0 && h <= 0:
			w, h = vw, vh
		case w <= 0:
			w = h * vw / vh
		case h <= 0:
			h = w * vh / vw
		}
	}
	return max(0, int(math.Round(w))), max(0, int(math.Round(h)))
}

// An unsupported paint (none, url(#gradient), etc.) is transparent.
func svgPaint(s string) color.NRGBA {
	s = strings.ToLower(strings.TrimSpace(s))
	if c, ok := colornames.Map[s]; ok {
		return color.NRGBA(c)
	}
	if raw, ok := strings.CutPrefix(s, "#"); ok {
		if len(raw) == 3 || len(raw) == 4 {
			var long strings.Builder
			for i := range len(raw) {
				long.WriteByte(raw[i])
				long.WriteByte(raw[i])
			}
			raw = long.String()
		}
		if len(raw) == 6 || len(raw) == 8 {
			channels := [4]byte{0, 0, 0, 255}
			if _, err := hex.Decode(channels[:], []byte(raw)); err == nil {
				return color.NRGBA{R: channels[0], G: channels[1], B: channels[2], A: channels[3]}
			}
		}
		return color.NRGBA{}
	}
	fn, body, ok := strings.Cut(s, "(")
	if !ok || (fn != "rgb" && fn != "rgba") || !strings.HasSuffix(body, ")") {
		return color.NRGBA{}
	}
	parts := strings.FieldsFunc(strings.TrimSuffix(body, ")"), func(r rune) bool { return r == ',' || r == '/' || r == ' ' || r == '\t' || r == '\n' })
	if len(parts) != 3 && len(parts) != 4 {
		return color.NRGBA{}
	}
	channels := [4]byte{0, 0, 0, 255}
	for i, s := range parts[:3] {
		raw, pct := strings.CutSuffix(s, "%")
		v, err := strconv.ParseFloat(raw, 64)
		if err != nil || math.IsNaN(v) || math.IsInf(v, 0) {
			return color.NRGBA{}
		}
		if pct {
			v = v * 255 / 100
		}
		channels[i] = byte(math.Round(min(255, max(0, v))))
	}
	if len(parts) == 4 {
		channels[3] = byte(math.Round(255 * svgOpacity(parts[3])))
	}
	return color.NRGBA{R: channels[0], G: channels[1], B: channels[2], A: channels[3]}
}
