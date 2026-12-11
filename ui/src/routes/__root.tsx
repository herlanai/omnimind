import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
import type { ReactNode } from "react";
import "katex/dist/katex.min.css";
import styles from "@/styles.css?url";

export const Route = createRootRoute({
  head: () => ({
    meta: [{ charSet: "utf-8" }, { name: "viewport", content: "width=device-width, initial-scale=1" }, { title: "omnimind · 创作工作台" }],
    links: [{ rel: "stylesheet", href: styles }],
  }),
  component: () => <Outlet />,
  shellComponent: ({ children }: { children: ReactNode }) => (
    <html lang="zh-CN"><head><HeadContent /></head><body>{children}<Scripts /></body></html>
  ),
  errorComponent: ({ error, reset }) => (
    <main className="loading-screen">
      <h1>工作台遇到错误</h1>
      <p>{error instanceof Error ? error.message : '请重新打开工作台'}</p>
      <button className="error-retry" type="button" onClick={reset}>重新打开工作台</button>
    </main>
  ),
  notFoundComponent: () => <main className="p-12"><h1>页面不存在</h1><a href="/">返回首页</a></main>,
});
