import * as vscode from 'vscode';

let decimalPanel: vscode.WebviewPanel | undefined = undefined;
const MAX_DEPTH = 10;
const FQ_DECIMAL_TYPE = 'github.com/shopspring/decimal.Decimal';

function isDecimalType(type: string | undefined): boolean {
  if (!type) return false;
  return type === FQ_DECIMAL_TYPE || type === `*${FQ_DECIMAL_TYPE}`;
}

export function activate(context: vscode.ExtensionContext) {
  context.subscriptions.push(
    vscode.commands.registerCommand('decimalInspector.inspect', () => {
      if (vscode.debug.activeDebugSession && vscode.debug.activeStackItem) {
		if (vscode.debug.activeStackItem instanceof vscode.DebugStackFrame && vscode.debug.activeStackItem.session.type === 'go') {
		  inspectFromStackItem(vscode.debug.activeStackItem);
		}
      }
    })
  );

  context.subscriptions.push(
    vscode.debug.onDidChangeActiveStackItem(stackItem => {
      if (stackItem instanceof vscode.DebugStackFrame && stackItem.session.type === 'go') {
        inspectFromStackItem(stackItem);
      }
    })
  );
}

export function deactivate() {}

async function inspectFromStackItem(stackItem: vscode.DebugStackFrame) {
  if (stackItem.session.type !== 'go') {
    return;
  }
  
  const session = stackItem.session;
  const frameId = stackItem.frameId;

  try {
    const scopesResp = await session.customRequest('scopes', { frameId });
    
    let allFoundDecimals: string[] = [];
    for (const scope of scopesResp.scopes) {
      const foundInScope = await findDecimalsRecursive(session, scope.variablesReference, frameId);
      allFoundDecimals = allFoundDecimals.concat(foundInScope);
    }
    
    updateDecimalPanel(allFoundDecimals);
  } catch (err) { /* Ignora errori */ }
}

async function findDecimalsRecursive(
  session: vscode.DebugSession,
  variablesReference: number,
  frameId: number,
  pathPrefix: string = '',
  depth: number = 0
): Promise<string[]> {
  if (depth > MAX_DEPTH) return [];
  let found: string[] = [];
  try {
    const varsResp = await session.customRequest('variables', { variablesReference });
    for (const variable of varsResp.variables) {
      // --- LA SOLUZIONE PER I PUNTATORI ---
      // Questa logica ora gestisce correttamente i nomi vuoti che appaiono
      // quando il debugger "dereferenzia" un puntatore.
      let fullPath = pathPrefix;
    
      if (fullPath.startsWith('(')) {
        continue;
      }
      if (variable.name.startsWith('[')) {
        // Caso Array/Slice: mySlice[0]
        fullPath = `${pathPrefix}${variable.name}`;
      } else if (variable.name) { // Aggiungi il nome solo se non è vuoto
        // Caso Struct: myStruct.myField
        fullPath = pathPrefix ? `${pathPrefix}.${variable.name}` : variable.name;
      }
      // Se il nome della variabile è vuoto, il percorso rimane quello del genitore (il puntatore).

      if (isDecimalType(variable.type)) {
        try {
          const expression = `call ${fullPath}.String()`;
          const evalResp = await session.customRequest('evaluate', { expression, frameId, context: 'repl' });
          if (evalResp?.result) {
            found.push(`<b>${fullPath}</b>: ${evalResp.result}`);
          }
        } catch (e) { /* ignora */ }
      } 
      else if (variable.variablesReference > 0) {
        const children = await findDecimalsRecursive(session, variable.variablesReference, frameId, fullPath, depth + 1);
        found = found.concat(children);
      }
    }
  } catch(e) { /* ignora */ }
  return found;
}

function updateDecimalPanel(entries: string[]) {
  const column = vscode.ViewColumn.Beside;
  if (decimalPanel) {
    if (entries.length === 0) {
      decimalPanel.dispose();
      return;
    }
    decimalPanel.webview.html = getHtmlForWebview(entries);
    decimalPanel.reveal(column, true);
  } else {
    if (entries.length === 0) { return; }
    decimalPanel = vscode.window.createWebviewPanel('decimalInspector', 'Decimal Inspector', column, { enableScripts: false });
    decimalPanel.webview.html = getHtmlForWebview(entries);
    decimalPanel.onDidDispose(() => { decimalPanel = undefined; }, undefined);
  }
}

function getHtmlForWebview(entries: string[]): string {
    const listItems = entries.map(e => `<li>${e}</li>`).join('');
    return `<!DOCTYPE html><html lang="en"><head><title>Decimal Inspector</title><style>body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#ccc;background-color:#1e1e1e;}ul{list-style-type:none;padding-left:0;}li{padding:4px 8px;border-bottom:1px solid #333;font-size:14px;}b{color:#c792ea;}</style></head><body><h2>Decimal Values in Scope</h2><ul>${listItems}</ul></body></html>`;
}