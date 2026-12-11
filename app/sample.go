package main

func sampleWorkspace() Workspace {
	return Workspace{Projects: []Project{
		{ID: "slow-notes", Name: "慢一点研究所", Documents: []Document{
			{ID: "attention", Kind: "article", Theme: "editorial", Cover: "/editorial-cover.jpg", Title: "把注意力还给生活",
				Updated: "2026-12-11T02:00:00Z", Slides: []Slide{}, Messages: []Message{},
				Body: "早晨醒来，手先于意识伸向手机。天气、未读消息、昨夜的新鲜事——等我真正起床，早上的第一段时间已经交给了屏幕。\n\n## 从一个不看手机的早晨开始\n\n有一天，我试着把手机留在卧室。烧一壶水，拉开窗帘，等阳光慢慢爬过桌沿。水开之前，我什么也没做。\n\n> 注意力停在哪里，生活就在哪里发生。\n\n后来我把这一小段时间留了下来。有时候写几行字，有时候只是坐着。等我想好今天最想做的一件事，再去看消息。"},
			{ID: "weekend", Kind: "article", Theme: "paper", Title: "周末散步地图", Updated: "2026-12-10T10:00:00Z", Slides: []Slide{}, Messages: []Message{}, Body: "## 第一站：河岸\n\n从旧桥出发，沿河往东走。记下路上想再来一次的地方。"},
			{ID: "issue", Kind: "slides", Theme: "editorial", Title: "冬日编辑部 · 选题会", Updated: "2026-12-09T10:00:00Z", Messages: []Message{},
				Slides: []Slide{{Title: "冬日编辑部", Body: "十二月选题会", Layout: "cover"}, {Title: "本月选题", Body: "把注意力还给生活\n周末散步地图\n一封写给冬天的信", Layout: "list"}}},
		}},
		{ID: "scraps", Name: "灵感手记", Documents: []Document{}},
	}}
}
