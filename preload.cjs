const { contextBridge, ipcRenderer, webUtils } = require("electron");

contextBridge.exposeInMainWorld("mitcad", {
  getPathForFile: file => webUtils.getPathForFile(file),
  chooseCli: () => ipcRenderer.invoke("choose-cli"),
  getCliPath: () => ipcRenderer.invoke("get-cli-path"),
  isBundledEngine: () => ipcRenderer.invoke("is-bundled-engine"),
  getCostSettings: () => ipcRenderer.invoke("get-cost-settings"),
  saveCostSettings: settings => ipcRenderer.invoke("save-cost-settings", settings),
  hasCachedDesign: filePath => ipcRenderer.invoke("has-cached-design", filePath),
  analyzeModel: input => ipcRenderer.invoke("analyze-model", input),
  inspectSurfaces: analysisId => ipcRenderer.invoke("inspect-surfaces", analysisId),
  onProgress: callback => {
    const listener = (_event, message) => callback(message);
    ipcRenderer.on("analysis-progress", listener);
    return () => ipcRenderer.removeListener("analysis-progress", listener);
  }
});
