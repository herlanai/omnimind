package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/herlanai/omnix/pkg/brand"
	"github.com/herlanai/omnix/pkg/credentials"
	ark "github.com/herlanai/omnix/pkg/imagegen/provider_ark"
)

const maxGeneratedImage = 24 << 20
const generatedImageDirectory = "generated-media"

type generatedAssets struct {
	fs.FS
	root string
}

func (a generatedAssets) Open(name string) (fs.File, error) {
	file, isImage := strings.CutPrefix(name, generatedImageDirectory+"/")
	if !isImage {
		return a.FS.Open(name)
	}
	stem, ext, ok := strings.Cut(file, ".")
	if !ok || len(stem) != 24 || (ext != "png" && ext != "jpeg" && ext != "svg") {
		return nil, fs.ErrNotExist
	}
	if _, err := hex.DecodeString(stem); err != nil {
		return nil, fs.ErrNotExist
	}
	root, err := os.OpenRoot(filepath.Join(a.root, generatedImageDirectory))
	if err != nil {
		return nil, err
	}
	defer root.Close()
	return root.Open(file)
}

func (s *Store) saveImage(data []byte) (string, error) {
	config, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || config.Width < 1 || config.Height < 1 || int64(config.Width)*int64(config.Height) > 40_000_000 || (format != "jpeg" && format != "png") {
		return "", errors.New("图片格式或尺寸不受支持")
	}
	return s.writeMedia(data, format)
}

func (s *Store) writeMedia(data []byte, format string) (string, error) {
	dir := filepath.Join(s.root, generatedImageDirectory)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return "", err
	}
	file := identifier() + "." + format
	if err := writeAtomic(filepath.Join(dir, file), data); err != nil {
		return "", err
	}
	return "/" + generatedImageDirectory + "/" + file, nil
}

func (s *Store) generateImage(ctx context.Context, project, prompt string, cfg aiConfig) (string, error) {
	return s.generateImageWithFetcher(ctx, project, prompt, cfg, fetchPublicImage)
}

func (s *Store) generateImageWithFetcher(ctx context.Context, project, prompt string, cfg aiConfig, fetch func(context.Context, string) ([]byte, error)) (string, error) {
	if strings.TrimSpace(cfg.ImageKey) == "" {
		return "", errors.New("请先在设置中填写图片生成 API Key")
	}
	if strings.TrimSpace(prompt) == "" {
		return "", errors.New("请描述要生成的图片")
	}
	creds := credentials.NewMemoryStore()
	if err := creds.Set(ctx, brand.NewCredentialRef("ARK_API_KEY"), cfg.ImageKey); err != nil {
		return "", err
	}
	client := ark.New(creds, ark.WithModel(cfg.ImageModel), ark.WithEndpoint(cfg.ImageEndpoint),
		ark.WithHTTPClient(&http.Client{
			Timeout:       3 * time.Minute,
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		}))
	response, err := client.Generate(ctx, ark.Request{Prompt: prompt})
	if err != nil {
		if ctx.Err() != nil {
			return "", ctx.Err()
		}
		// The chat is persisted. Never include provider payloads or signed URLs.
		var apiErr *ark.APIError
		if errors.As(err, &apiErr) {
			switch apiErr.StatusCode {
			case http.StatusUnauthorized, http.StatusForbidden:
				return "", errors.New("图片生成授权失败，请检查图片 API Key 和模型权限")
			case http.StatusTooManyRequests:
				return "", errors.New("图片生成请求过多，请稍后再试")
			case http.StatusOK:
				return "", errors.New("图片服务未能生成图片，请调整描述后重试")
			default:
				return "", fmt.Errorf("图片生成失败（HTTP %d），请检查图片服务地址和模型", apiErr.StatusCode)
			}
		}
		return "", errors.New("图片服务请求失败或响应无效，请检查网络和图片服务地址")
	}
	for _, result := range response.Data {
		if result.Error != nil {
			continue
		}
		data, err := fetch(ctx, result.URL)
		if ctx.Err() != nil {
			return "", ctx.Err()
		}
		if err != nil {
			return "", errors.New("图片已生成，但下载失败，请检查网络和图片地址")
		}
		src, err := s.saveImage(data)
		if err != nil {
			return "", err
		}
		if err := s.registerMaterial(project, material{URL: src, Name: "OmniX 生成图片"}); err != nil {
			_ = os.Remove(filepath.Join(s.root, generatedImageDirectory, filepath.Base(src)))
			return "", err
		}
		return src, nil
	}
	return "", errors.New("图片服务没有返回可用图片")
}

func (a *API) importMedia(_ context.Context, in exportRequest) (string, error) {
	if err := a.unstageExport(&in); err != nil {
		return "", err
	}
	data, err := base64.StdEncoding.DecodeString(in.Content)
	if err != nil || len(data) == 0 || len(data) > 1<<20 {
		return "", errors.New("无法导入图片，支持单张 1 MB 以内的处理后图片")
	}
	return a.store.saveImage(data)
}
