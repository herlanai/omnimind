//go:build !darwin

package main

import "errors"

func recognizeMediaText(_ string) (string, error) {
	return "", errors.New("本机图片文字识别仅支持 macOS")
}
