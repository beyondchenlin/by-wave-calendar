(() => {
  "use strict";
  const ua = navigator.userAgent || "";
  const web = !!document.querySelector('link[rel="manifest"]') && /^https?:$/.test(location.protocol);
  const mode = matchMedia("(display-mode: standalone)");
  const isStandalone = () => mode.matches || navigator.standalone === true;
  const isApple = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  const isMacSafari = /Macintosh/i.test(ua) && /Version\/.*Safari/i.test(ua) && !/Chrome|Edg/i.test(ua);
  const inAppName = () => {
    if (/MicroMessenger/i.test(ua)) return "微信";
    if (/aweme|BytedanceWebview|ToutiaoMicroApp|NewsArticle/i.test(ua)) return "抖音";
    if (/QQ\//i.test(ua)) return "QQ";
    if (/Weibo/i.test(ua)) return "微博";
    if (/BaiduBoxApp/i.test(ua)) return "百度";
    return "";
  };
  let deferred = null, busy = false, installedFlag = false;

  if (web) {
    window.addEventListener("beforeinstallprompt", e => {
      e.preventDefault();
      deferred = e;
      window.onPwaStateChange?.();
    });
    window.addEventListener("appinstalled", () => {
      deferred = null;
      installedFlag = true;
      window.onPwaStateChange?.();
    });
    mode.addEventListener?.("change", () => window.onPwaStateChange?.());
  }

  async function promptInstall() {
    if (!deferred || busy) return "unavailable";
    const ev = deferred;
    deferred = null;
    busy = true;
    try {
      await ev.prompt();
      const res = await ev.userChoice;
      window.onPwaStateChange?.();
      return res?.outcome === "accepted" ? "accepted" : "dismissed";
    } catch {
      return "unavailable";
    } finally {
      busy = false;
    }
  }

  function guideHtml() {
    const app = inAppName();
    if (!web) {
      return '<div class="info-box">'
        + '<p><b>当前打开的是本地单机 HTML 文件：</b>它天然离线可用，数据保存在当前浏览器里。</p>'
        + '<p><b>想在手机桌面放一个图标？</b>建议打开抖音粉丝群里指导老师发的<b>网页版链接</b>（需用手机自带浏览器打开），再按下方步骤添加到桌面，断网同样秒开、不丢记录。</p>'
        + '<p><b>若习惯继续用本单机文件：</b>可先在「我的」里定期点「导出完整备份」，防清理缓存丢失。</p></div>';
    }
    if (app) {
      return '<div class="info-box">'
        + '<p><b>检测到您正在「' + app + '」内置浏览器中打开：</b>内置浏览器不支持直接放到手机桌面，也容易清理缓存。</p>'
        + '<p><b>第 1 步：</b>点屏幕右上角 <b>···</b>（三个点）→ 选择<b>「' + (isApple ? '在 Safari 中打开' : '在浏览器打开 / 用默认浏览器打开') + '」</b>。</p>'
        + '<p><b>第 2 步：</b>跳转后，' + (isApple ? '点底部中间「分享图标 ↑」→「添加到主屏幕」→「添加」' : '点浏览器菜单（底部 ≡ 或右上角 ⋮）→「添加到桌面 / 安装应用」') + '，桌面就会出现蓝色叶子图标。</p></div>';
    }
    if (isApple) {
      return '<div class="info-box">'
        + '<p><b>iPhone / iPad 添加到桌面（2 步）：</b></p>'
        + '<p><b>第 1 步：</b>使用手机自带 <b>Safari 浏览器</b>打开本页，轻点屏幕底部中间的<b>「分享图标 ↑」</b>。</p>'
        + '<p><b>第 2 步：</b>向上滑动菜单，点<b>「添加到主屏幕」</b>→ 点右上角<b>「添加」</b>，桌面上就会出现《糖友日历》图标，断网也能直接打开。</p></div>';
    }
    if (isAndroid) {
      return '<div class="info-box">'
        + '<p><b>安卓手机（华为/小米/OPPO/vivo/荣耀等）添加到桌面：</b></p>'
        + '<p><b>第 1 步：</b>确认在系统自带浏览器、Edge 或 Chrome 中打开本页。</p>'
        + '<p><b>第 2 步：</b>轻点底部菜单 <b>≡</b> 或右上角 <b>⋮</b> → 选择<b>「添加到桌面」「添加到主屏幕」或「安装应用」</b>→ 确认添加即可。</p>'
        + '<p><i>提示：若提示缺少桌面快捷方式权限，按系统弹窗点「允许」即可；不会操作可回抖音粉丝群找指导老师发图手把手带您设。</i></p></div>';
    }
    if (isMacSafari) {
      return '<div class="info-box"><p>在 Safari 顶部菜单栏点<b>「文件」→「添加到程序坞」</b>即可像独立应用一样打开。</p></div>';
    }
    return '<div class="info-box"><p>用 <b>Chrome</b> 或 <b>Edge</b> 打开本页，点地址栏右侧的<b>安装图标</b>，或点右上角菜单选择<b>「安装糖友日历」</b>。</p></div>';
  }

  window.TANGYOU_PWA = {
    isWeb: web,
    isStandalone: () => isStandalone() || installedFlag,
    inAppName,
    isApple,
    isAndroid,
    canPrompt: () => !!deferred,
    promptInstall,
    guideHtml,
  };
})();
