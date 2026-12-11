package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"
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

func readCodexImage(path string) ([]byte, error) {
	root := os.Getenv("CODEX_HOME")
	if root == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return nil, err
		}
		root = filepath.Join(home, ".codex")
	}
	root = filepath.Join(root, "generated_images")
	relative, err := filepath.Rel(root, path)
	if err != nil || !filepath.IsLocal(relative) {
		return nil, errors.New("Codex 返回了无法导入的图片位置")
	}
	dir, err := os.OpenRoot(root)
	if err != nil {
		return nil, err
	}
	defer dir.Close()
	file, err := dir.Open(relative)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() || info.Size() > maxGeneratedImage {
		return nil, errors.New("Codex 图片不可读取或体积过大")
	}
	return io.ReadAll(io.LimitReader(file, maxGeneratedImage+1))
}

func (s *Store) importCodexImage(item codexItem) (string, error) {
	var data []byte
	var err error
	if item.Result != "" && len(item.Result) <= base64.StdEncoding.EncodedLen(maxGeneratedImage) {
		encoded := item.Result
		if strings.HasPrefix(encoded, "data:image/") {
			_, encoded, _ = strings.Cut(encoded, ",")
		}
		data, err = base64.StdEncoding.DecodeString(encoded)
	}
	if len(data) == 0 && item.SavedPath != "" {
		data, err = readCodexImage(item.SavedPath)
	}
	if err != nil || len(data) == 0 || len(data) > maxGeneratedImage {
		return "", errors.New("无法读取 Codex 返回的图片文件")
	}
	return s.saveImage(data)
}

func (s *Store) saveImage(data []byte) (string, error) {
	config, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || config.Width < 1 || config.Height < 1 || int64(config.Width)*int64(config.Height) > 40_000_000 || (format != "jpeg" && format != "png") {
		return "", errors.New("Codex 返回的图片格式或尺寸不受支持")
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

func (s *Store) generateCodexImage(ctx context.Context, binary, dir string, paths []string, prompt string, choice ModelChoice, images []string, emit func(agentUpdate)) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Minute)
	defer cancel()
	var path string
	err := streamCodex(ctx, cancel, binary, dir, paths, prompt, choice, &agentText{emit: emit, images: images}, func(item codexItem) error {
		if item.Status != "completed" || path != "" {
			return nil
		}
		var err error
		path, err = s.importCodexImage(item)
		return err
	})
	if err != nil {
		return "", err
	}
	if path == "" {
		return "", errors.New("Codex 没有返回原生图片。请检查本机 Codex 版本及当前账号是否支持图片生成")
	}
	return path, nil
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
