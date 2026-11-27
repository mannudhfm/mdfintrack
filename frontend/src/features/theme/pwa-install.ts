interface InstallPrompt extends Event {
  prompt(): Promise<unknown>;
}
let pending: InstallPrompt | undefined;
export const pwaInstaller = {
  watch() {
    window.addEventListener("beforeinstallprompt", (event) => {
      event.preventDefault();
      pending = event as InstallPrompt;
    });
    window.addEventListener("appinstalled", () => {
      pending = undefined;
    });
  },
  get() {
    return pending;
  },
  clear() {
    pending = undefined;
  },
};
