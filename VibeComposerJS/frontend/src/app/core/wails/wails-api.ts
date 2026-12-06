export interface AppInfo {
  name: string;
  version: string;
  midiFileDrag: boolean;
}

interface WailsApp {
  GetAppInfo(): Promise<AppInfo>;
  DragMidiFile(name: string, midiBase64: string): Promise<boolean>;
  SavePortableProject(name: string, exportName: string, projectJson: string): Promise<boolean>;
}

declare global {
  interface Window {
    runtime?: { BrowserOpenURL(url: string): void };
    go?: {
      main?: {
        App?: WailsApp;
      };
    };
  }
}

export async function getAppInfo(): Promise<AppInfo | null> {
  const app = window.go?.main?.App;
  if (!app) {
    return null;
  }

  return app.GetAppInfo();
}

export async function dragMidiFile(name: string, bytes: Uint8Array): Promise<boolean> {
  const app = window.go?.main?.App;
  if (!app?.DragMidiFile) return false;
  const chunks: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 8192)));
  }
  return app.DragMidiFile(name, btoa(chunks.join('')));
}

export function savePortableProjectFile(name: string, exportName: string, projectJson: () => string): Promise<boolean> | undefined {
  const app = globalThis.window?.go?.main?.App;
  if (!app?.SavePortableProject) return undefined;
  return Promise.resolve().then(() => app.SavePortableProject(name, exportName, projectJson()));
}

export function openInSystemBrowser(url: string): boolean {
  const runtime = window.runtime;
  if (!runtime?.BrowserOpenURL) {
    return false;
  }
  runtime.BrowserOpenURL(url);
  return true;
}
