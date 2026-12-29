//go:build darwin

package main

import (
	"errors"
	"fmt"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"unicode/utf8"
	"unsafe"

	"github.com/ebitengine/purego"
	"github.com/ebitengine/purego/objc"
)

type mediaImageIO struct {
	source                                         func(objc.ID, objc.ID) uintptr
	thumbnail                                      func(uintptr, uintptr, objc.ID) uintptr
	release                                        func(uintptr)
	always, transform, maxPixels, cache, immediate objc.ID
}

// Keep the framework handles loaded for the lifetime of the Objective-C classes
// and cached function pointers. Do not load Vision on startup or in non-OCR jobs.
var loadMediaVision = sync.OnceValues(func() (*mediaImageIO, error) {
	for _, name := range []string{"Foundation", "ImageIO", "Vision"} {
		if _, err := purego.Dlopen("/System/Library/Frameworks/"+name+".framework/"+name, purego.RTLD_LAZY|purego.RTLD_GLOBAL); err != nil {
			return nil, err
		}
	}
	var readPointer func(*objc.ID, uintptr, uintptr) uintptr
	api := &mediaImageIO{}
	for symbol, fn := range map[string]any{
		"CGImageSourceCreateWithURL":          &api.source,
		"CGImageSourceCreateThumbnailAtIndex": &api.thumbnail,
		"CFRelease":                           &api.release,
		"memcpy":                              &readPointer,
	} {
		address, err := purego.Dlsym(purego.RTLD_DEFAULT, symbol)
		if err != nil {
			return nil, err
		}
		purego.RegisterFunc(fn, address)
	}
	// ImageIO exports references to CFString keys, not strings by value.
	for symbol, key := range map[string]*objc.ID{
		"kCGImageSourceCreateThumbnailFromImageAlways": &api.always,
		"kCGImageSourceCreateThumbnailWithTransform":   &api.transform,
		"kCGImageSourceThumbnailMaxPixelSize":          &api.maxPixels,
		"kCGImageSourceShouldCacheImmediately":         &api.immediate,
		"kCGImageSourceShouldCache":                    &api.cache,
	} {
		address, err := purego.Dlsym(purego.RTLD_DEFAULT, symbol)
		if err != nil {
			return nil, err
		}
		readPointer(key, address, unsafe.Sizeof(*key))
		if *key == 0 {
			return nil, fmt.Errorf("ImageIO 缺少 %s", symbol)
		}
	}
	return api, nil
})

// Serialize expensive image decodes and model runs even if multiple projects
// request a scan at the same time. Each call owns its handler, request and pool.
var mediaVisionMu sync.Mutex

func recognizeMediaText(path string) (string, error) {
	if !filepath.IsAbs(path) || strings.IndexByte(path, 0) >= 0 || !utf8.ValidString(path) {
		return "", errors.New("图片路径无效")
	}
	mediaVisionMu.Lock()
	defer mediaVisionMu.Unlock()
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	api, err := loadMediaVision()
	if err != nil {
		return "", fmt.Errorf("无法加载系统文字识别组件：%w", err)
	}
	sel := objc.RegisterName
	class := func(name string) objc.ID { return objc.ID(objc.GetClass(name)) }
	pool := class("NSAutoreleasePool").Send(sel("new"))
	if pool == 0 {
		return "", errors.New("无法初始化系统文字识别环境")
	}
	defer pool.Send(sel("drain"))
	nsString := func(s string) objc.ID { return class("NSString").Send(sel("stringWithUTF8String:"), s) }
	url := class("NSURL").Send(sel("fileURLWithPath:"), nsString(path))
	if url == 0 {
		return "", errors.New("无法读取图片路径")
	}
	// Decode upright (including EXIF rotation) and cap the longest edge at
	// 3072 px before Vision creates its own working buffers.
	options := class("NSMutableDictionary").Send(sel("dictionary"))
	set := sel("setObject:forKey:")
	options.Send(set, class("NSNumber").Send(sel("numberWithBool:"), false), api.cache)
	source := api.source(url, options)
	if source == 0 {
		return "", errors.New("无法打开待识别的图片")
	}
	defer api.release(source)
	yes := class("NSNumber").Send(sel("numberWithBool:"), true)
	options = class("NSMutableDictionary").Send(sel("dictionary"))
	options.Send(set, yes, api.immediate)
	options.Send(set, yes, api.always)
	options.Send(set, yes, api.transform)
	options.Send(set, class("NSNumber").Send(sel("numberWithInteger:"), int64(3072)), api.maxPixels)
	image := api.thumbnail(source, 0, options)
	if image == 0 {
		return "", errors.New("无法解码待识别的图片")
	}
	defer api.release(image)
	request := class("VNRecognizeTextRequest").Send(sel("new"))
	if request == 0 {
		return "", errors.New("当前系统不支持 Vision 文字识别")
	}
	defer request.Send(sel("release"))
	request.Send(sel("setRecognitionLevel:"), int64(0)) // VNRequestTextRecognitionLevelAccurate
	request.Send(sel("setPreferBackgroundProcessing:"), true)
	request.Send(sel("setUsesLanguageCorrection:"), true)
	languages := class("NSMutableArray").Send(sel("array"))
	for _, language := range []string{"zh-Hans", "zh-Hant", "en-US"} {
		languages.Send(sel("addObject:"), nsString(language))
	}
	request.Send(sel("setRecognitionLanguages:"), languages)
	handler := class("VNImageRequestHandler").Send(sel("alloc")).Send(sel("initWithCGImage:options:"), image, class("NSDictionary").Send(sel("dictionary")))
	if handler == 0 {
		return "", errors.New("无法初始化图片识别任务")
	}
	defer handler.Send(sel("release"))
	requests := class("NSArray").Send(sel("arrayWithObject:"), request)
	var problem objc.ID
	if !objc.Send[bool](handler, sel("performRequests:error:"), requests, &problem) {
		if problem != 0 {
			message := objc.Send[string](problem.Send(sel("localizedDescription")), sel("UTF8String"))
			return "", fmt.Errorf("系统文字识别失败：%s", message)
		}
		return "", errors.New("系统文字识别失败")
	}
	results := request.Send(sel("results"))
	var text strings.Builder
	at, top := sel("objectAtIndex:"), sel("topCandidates:")
	first, value, utf8String := sel("firstObject"), sel("string"), sel("UTF8String")
	for i, count := uintptr(0), uintptr(results.Send(sel("count"))); i < count; i++ {
		candidate := results.Send(at, i).Send(top, uintptr(1)).Send(first)
		if candidate == 0 {
			continue
		}
		line := strings.TrimSpace(objc.Send[string](candidate.Send(value), utf8String))
		if line != "" {
			if text.Len() > 0 {
				text.WriteByte('\n')
			}
			text.WriteString(line)
		}
	}
	return text.String(), nil
}
