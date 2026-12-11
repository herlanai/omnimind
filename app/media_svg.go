package main

import (
	"bytes"
	"encoding/xml"
	"errors"
	"io"
	"regexp"
	"slices"
	"strings"
)

var svgLocalPaint = regexp.MustCompile(`^url\(#[a-zA-Z0-9_.-]+\)$`)

func sanitizeMaterialSVG(data []byte) ([]byte, error) {
	const namespace = "http://www.w3.org/2000/svg"
	elements := strings.Fields("svg g defs symbol title desc rect path circle ellipse line polyline polygon text tspan clipPath mask marker linearGradient radialGradient stop")
	attributes := strings.Fields("id viewBox width height x y x1 x2 y1 y2 cx cy r rx ry d points transform fill stroke color fill-opacity stroke-opacity opacity stroke-width stroke-dasharray stroke-linecap stroke-linejoin fill-rule clip-rule clip-path mask marker-start marker-mid marker-end gradientUnits gradientTransform offset stop-color stop-opacity font-size font-weight font-family text-anchor dominant-baseline preserveAspectRatio dx dy refX refY markerWidth markerHeight orient")
	decoder := xml.NewDecoder(bytes.NewReader(data))
	var out bytes.Buffer
	encoder := xml.NewEncoder(&out)
	depth, skip := 0, 0
	started := false
	for {
		token, err := decoder.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, err
		}
		switch item := token.(type) {
		case xml.Directive:
			return nil, errors.New("SVG 图片包含不支持的声明")
		case xml.StartElement:
			if skip > 0 {
				skip++
				continue
			}
			if depth == 0 && (started || item.Name.Local != "svg") {
				return nil, errors.New("无效的 SVG 图片")
			}
			if (item.Name.Space != "" && item.Name.Space != namespace) || !slices.Contains(elements, item.Name.Local) {
				skip = 1
				continue
			}
			if depth >= 64 {
				return nil, errors.New("SVG 图层过深")
			}
			item.Name.Space = ""
			clean := make([]xml.Attr, 0, len(item.Attr))
			if depth == 0 {
				started = true
				clean = append(clean, xml.Attr{Name: xml.Name{Local: "xmlns"}, Value: namespace})
			}
			for _, attr := range item.Attr {
				if attr.Name.Space != "" || !slices.Contains(attributes, attr.Name.Local) {
					continue
				}
				if strings.Contains(strings.ToLower(attr.Value), "url") && !svgLocalPaint.MatchString(strings.TrimSpace(attr.Value)) {
					continue
				}
				clean = append(clean, attr)
			}
			item.Attr = clean
			if err := encoder.EncodeToken(item); err != nil {
				return nil, err
			}
			depth++
		case xml.EndElement:
			if skip > 0 {
				skip--
				continue
			}
			depth--
			item.Name.Space = ""
			if err := encoder.EncodeToken(item); err != nil {
				return nil, err
			}
		case xml.CharData:
			if depth > 0 && skip == 0 {
				if err := encoder.EncodeToken(item); err != nil {
					return nil, err
				}
			}
		}
	}
	if !started || depth != 0 {
		return nil, errors.New("无效的 SVG 图片")
	}
	if err := encoder.Flush(); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}
