import { copyFileSync, cpSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";

const root = resolve(import.meta.dirname, "..");
const electronDist = join(root, "node_modules", "electron", "dist");
const distDesktop = join(root, "dist-desktop");
const outputDir = join(root, "release", "Port-Cendre-win32-x64");
const resourcesApp = join(outputDir, "resources", "app");

console.log("==> Vérification des prérequis...");
if (!existsSync(electronDist)) {
  console.error("Erreur: electron/dist n'existe pas.");
  process.exit(1);
}
if (!existsSync(distDesktop)) {
  console.error("Erreur: dist-desktop n'existe pas.");
  process.exit(1);
}

console.log("==> Préparation du dossier de sortie:", outputDir);
if (existsSync(outputDir)) {
  rmSync(outputDir, { recursive: true, force: true });
}
mkdirSync(outputDir, { recursive: true });

console.log("==> Copie des binaires Windows Electron...");
cpSync(electronDist, outputDir, { recursive: true });

const oldExe = join(outputDir, "electron.exe");
const newExe = join(outputDir, "Port-Cendre.exe");
if (existsSync(oldExe)) {
  renameSync(oldExe, newExe);
  console.log("==> Renommé electron.exe -> Port-Cendre.exe");
}

const defaultAsar = join(outputDir, "resources", "default_app.asar");
if (existsSync(defaultAsar)) {
  rmSync(defaultAsar, { force: true });
}

console.log("==> Installation de l'application dans resources/app...");
mkdirSync(resourcesApp, { recursive: true });

// Écriture du package.json de l'app Electron
writeFileSync(
  join(resourcesApp, "package.json"),
  JSON.stringify(
    {
      name: "port-cendre",
      version: "1.0.0",
      main: "main.cjs",
    },
    null,
    2,
  ),
);

// Écriture du main.cjs Electron
const mainCjs = `const { app, BrowserWindow, Menu } = require('electron');
const path = require('path');

Menu.setApplicationMenu(null);

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 720,
    minWidth: 960,
    minHeight: 540,
    title: 'Port-Cendre',
    backgroundColor: '#07090c',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: false
    }
  });

  win.loadFile(path.join(__dirname, 'dist', 'index.html'));

  win.once('ready-to-show', () => {
    win.show();
  });
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
`;

writeFileSync(join(resourcesApp, "main.cjs"), mainCjs);

// Copie des assets buildés
const appDist = join(resourcesApp, "dist");
cpSync(distDesktop, appDist, { recursive: true });
if (existsSync(join(appDist, "desktop.html")) && !existsSync(join(appDist, "index.html"))) {
  copyFileSync(join(appDist, "desktop.html"), join(appDist, "index.html"));
}

console.log("==> Succès ! Exécutable créé :");
console.log("    " + newExe);
