export function initializeStickyHeaders() {
  function updateOffsets() {
    const notice = document.getElementById("app-notice");
    const noticeHeight = notice && !notice.hidden ? notice.getBoundingClientRect().height : 0;
    const screen = document.querySelector(".screen:not([hidden])");
    const header = screen?.querySelector(":scope > .sticky-header");
    const headerHeight = header?.getBoundingClientRect().height ?? 0;
    document.documentElement.style.setProperty("--notice-height", `${noticeHeight}px`);
    document.documentElement.style.setProperty("--page-header-height", `${headerHeight}px`);
    const chatHeader = document.querySelector(".chat-panel > .sticky-header");
    const workbench = document.querySelector(".workbench-body");
    if (chatHeader && workbench) {
      workbench.style.setProperty("--panel-header-height", `${chatHeader.getBoundingClientRect().height}px`);
    }
  }

  const observer = new ResizeObserver(updateOffsets);
  for (const header of document.querySelectorAll(".sticky-header, #app-notice")) observer.observe(header);
  updateOffsets();
}
