// The VS Code side: starts Relva's language server, the same one as `relva lsp`, and shows what it finds.
// The server is part of the extension, so nobody has to install anything else first.
import { workspace } from 'vscode'; import { LanguageClient, TransportKind } from 'vscode-languageclient/node';
let client;
export async function activate(context) {
  const watcher = workspace.createFileSystemWatcher('**/*.rv'); context.subscriptions.push(watcher); // a file that another one uses may change outside the editor
  client = new LanguageClient('relva', 'Relva', { module: context.asAbsolutePath('out/server.mjs'), transport: TransportKind.stdio }, {
    documentSelector: [{ language: 'relva', scheme: 'file' }, { language: 'relva', scheme: 'untitled' }], synchronize: { fileEvents: watcher } });
  await client.start();
}
export const deactivate = () => client?.stop();
