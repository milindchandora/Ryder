/** Theme (light/dark) shared by the layout and the switch. Plain module: safe on server and client. */

/** Saved on this device only. No saved choice = follow the phone/computer's own setting. */
export const THEME_KEY = "ryder-theme";

/** Runs in <head> before the page paints, so a dark-mode visitor never sees a white flash. */
export const THEME_SCRIPT = `try{var t=localStorage.getItem("${THEME_KEY}");if(t!=="light"&&t!=="dark")t=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";document.documentElement.classList.toggle("dark",t==="dark")}catch(e){}`;
