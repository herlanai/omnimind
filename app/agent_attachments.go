package main

import (
	"bytes"
	"encoding/base64"
	"errors"
	"fmt"
	"image"
	"strings"
)

type attachment struct {
	Name  string `json:"name"`
	Text  string `json:"text,omitempty"`
	Image string `json:"image,omitempty"`
}

func attachmentContext(files []attachment) (string, []string, error) {
	var text strings.Builder
	var images []string
	if len(files) > 5 {
		return "", nil, errors.New("最多添加 5 个附件")
	}
	for _, file := range files {
		if len(file.Name) > 1024 || file.Name == "" || (file.Text == "") == (file.Image == "") {
			return "", nil, errors.New("附件内容无效")
		}
		if file.Image == "" {
			fmt.Fprintf(&text, "\n文件 %q：\n%s\n", file.Name, file.Text)
			continue
		}
		encoded, ok := strings.CutPrefix(file.Image, "data:image/jpeg;base64,")
		data, err := base64.StdEncoding.DecodeString(encoded)
		if !ok || err != nil {
			return "", nil, errors.New("图片数据无效")
		}
		config, format, err := image.DecodeConfig(bytes.NewReader(data))
		if err != nil || format != "jpeg" || config.Width > 2048 || config.Height > 2048 {
			return "", nil, errors.New("附件图片无法解析")
		}
		images = append(images, file.Image)
		fmt.Fprintf(&text, "\n图片 %d：%q\n", len(images), file.Name)
	}
	if text.Len() > 90000 {
		return "", nil, errors.New("附件文字过长，请分批发送")
	}
	return text.String(), images, nil
}
