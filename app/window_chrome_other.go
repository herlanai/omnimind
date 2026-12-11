//go:build !darwin

package main

func installWindowChrome() (int, func()) { return 0, func() {} }

func setPresentationFullscreen(bool) (bool, error) { return false, nil }
