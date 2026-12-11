package main

import (
	"encoding/json"
	"errors"
	"slices"
	"strings"
)

func deckMarkdown(slides []Slide) string {
	var pages []string
	for _, slide := range slides {
		title := strings.TrimSpace(strings.ReplaceAll(slide.Title, "\n", " "))
		if title == "" {
			title = "未命名页面"
		}
		pages = append(pages, "## "+title+"\n"+strings.TrimSpace(slide.Body))
	}
	return strings.Join(pages, "\n\n")
}

func parseDeck(markdown string, original []Slide) ([]Slide, error) {
	var pages []Slide
	var body []string
	perPage := func() {
		if len(pages) > 0 {
			pages[len(pages)-1].Body = strings.TrimSpace(strings.Join(body, "\n"))
		}
		body = nil
	}
	for _, line := range strings.Split(strings.ReplaceAll(strings.TrimSpace(markdown), "\r\n", "\n"), "\n") {
		if strings.HasPrefix(line, "## ") {
			perPage()
			title := strings.TrimSpace(strings.TrimPrefix(line, "## "))
			if title == "" {
				return nil, errors.New("幻灯片标题不能为空")
			}
			page := Slide{Title: title, Layout: "list"}
			if len(pages) < len(original) {
				page.Layout = original[len(pages)].Layout
				page.Elements = original[len(pages)].Elements
			}
			pages = append(pages, page)
		} else {
			if len(pages) == 0 && strings.TrimSpace(line) != "" {
				return nil, errors.New("每张幻灯片必须以二级标题开头")
			}
			body = append(body, line)
		}
	}
	perPage()
	if len(pages) == 0 || len(pages) > 40 {
		return nil, errors.New("演示文稿应包含 1–40 张幻灯片")
	}
	for _, page := range pages {
		if err := checkSlide(page); err != nil {
			return nil, err
		}
	}
	return pages, nil
}

func checkSlide(page Slide) error {
	if len([]rune(page.Title)) > 170 || len(page.Body) > maxAgentText {
		return errors.New("幻灯片内容过长，请缩短后再生成")
	}
	return checkSlideElements(page.Elements)
}

func checkSlideElements(elements []SlideElement) error {
	if len(elements) > 48 {
		return errors.New("每张幻灯片最多可编辑 48 个元素")
	}
	ids := make(map[string]bool, len(elements))
	for _, element := range elements {
		if !slices.Contains([]string{"title", "body", "text", "rect", "ellipse", "image"}, element.Kind) ||
			element.ID == "" || len(element.ID) > 64 || ids[element.ID] ||
			element.X < 0 || element.Y < 0 || element.W < 1 || element.H < 1 ||
			element.X+element.W > 100.01 || element.Y+element.H > 100.01 || len(element.Value) > 6000 {
			return errors.New("幻灯片包含无效的元素")
		}
		ids[element.ID] = true
	}
	return nil
}

func parseModelRevision(output string) (modelReply, bool) {
	for text := output; text != ""; {
		start := strings.IndexByte(text, '{')
		if start == -1 {
			break
		}
		text = text[start:]
		var proposal modelReply
		decoder := json.NewDecoder(strings.NewReader(text))
		if err := decoder.Decode(&proposal); err == nil && (proposal.Proposal != "" || proposal.Message != "" || proposal.ImagePrompt != "") {
			return proposal, true
		}
		// A model can add a short preamble or place the object inside a fence.
		text = text[1:]
	}
	return modelReply{}, false
}
