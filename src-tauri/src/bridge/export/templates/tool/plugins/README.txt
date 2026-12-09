外挂插件目录
============

把任意 .js / .css 放进本目录，即可扩展幻灯片工具（例如引入 jQuery、echarts、
你自己的动画脚本或样式）。两种登记方式：

方式一（推荐，离线可靠）：
  编辑本目录的 manifest.js，把文件名加进数组，例如：
    window.__PLUGINS__ = ["jquery.min.js", "my-effect.js", "my-style.css"];
  工具启动时会自动按清单加载。

方式二（面板）：
  打开 index.html，在右侧「设置 → 外挂插件 plugins/」的文本域里，
  每行写一个文件名，保存后下次打开也会自动加载。

说明：
  - 由于浏览器 file:// 安全限制，JS 无法自动枚举目录里的文件，
    所以需要上面两种方式之一告知工具要加载哪些文件名（无需写代码）。
  - 已内置 6 款动画库在 lib/anim/（animate.css / GSAP / anime.js /
    confetti / typed.js / particles.js），无需再放这里。
