// Give authored buttons and form controls stable test identities without changing app handlers.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(new URL('../../backend/package.json', import.meta.url));
const { parse } = require('@babel/parser');
export const frontendRoot = fileURLToPath(new URL('../../frontend/', import.meta.url));
const hasButtonClass = value => String(value || '').split(/\s+/).some(name =>
  /(?:^|-)(?:btn|button)(?:-|$)/.test(name) || name === 'wallet-attest-link');

function walk(node, visit) {
  if (!node || typeof node !== 'object') return;
  if (typeof node.type === 'string') visit(node);
  for (const [key, value] of Object.entries(node)) {
    if (key === 'loc' || key === 'extra' || key === 'comments' || key.endsWith('Comments')) continue;
    if (Array.isArray(value)) value.forEach(child => walk(child, visit));
    else if (value && typeof value === 'object') walk(value, visit);
  }
}

export function instrumentControls(source, filename) {
  const sites = [];
  const edits = [];
  const repetitions = new Map();
  const add = (offset, snippet, kind, end, insertion = offset + 7, receiver = null, interaction = 'click', controlType = 'button') => {
    const signature = snippet.replace(/\s+/g, ' ').trim();
    // A plain link's identity is salted so that adding links never renumbers a button with the same markup.
    const salt = controlType === 'link' ? `${kind}:link` : kind;
    const hash = crypto.createHash('sha256').update(`${filename}\n${salt}\n${signature}`).digest('hex').slice(0, 14);
    const count = (repetitions.get(hash) || 0) + 1;
    repetitions.set(hash, count);
    const id = `control-${hash}-${count}`;
    sites.push({ id, source: filename, line: source.slice(0, offset).split('\n').length, kind, markup: signature, interaction, controlType });
    if (kind === 'element') {
      // The Activity log sanitizes stored HTML and retains classes, but strips
      // instrumentation attributes. Carry the exact origin through that same filter.
      const logClass = /\bclass=["']cb-link (?:agent|proposal)-link-clickable(?=["'])/.exec(snippet);
      if (logClass) {
        const at = offset + logClass.index + logClass[0].length;
        edits.push({ start: at, end: at, value: ` ui-${id}` });
        return;
      }
      // The unquoted attribute contains only ASCII letters, digits and hyphens. It is safe inside
      // HTML, single/double-quoted JavaScript strings and template literals alike.
      edits.push({ start: insertion, end: insertion, value: ` data-ui-control=${id}` });
    } else if (kind === 'role') {
      edits.push({ start: offset, end, value: `((e)=>(e.setAttribute('data-ui-control',[(e.getAttribute('data-ui-control')||''),'${id}'].filter(Boolean).join(' ')),e.setAttribute('role','${controlType === 'slider' ? 'slider' : 'button'}')))(${receiver})` });
    } else {
      const original = source.slice(offset, end);
      // A generic factory may set role=button after createElement returns (for example a
      // transaction row). Mark its created node now; the recorder only observes button roles.
      edits.push({ start: offset, end, value: `((e)=>(e.setAttribute('data-ui-control','${id}'),e))(${original})` });
    }
  };
  const markup = (text, offset) => {
    for (const match of text.matchAll(/<([a-z][\w:-]*)\b/gi)) {
      const start = offset + match.index;
      // An interpolated attribute splits a template into several quasis. The opening token is
      // enough to locate the button; requiring its '>' in this quasi misses dynamic controls.
      const end = source.indexOf('>', start);
      const snippet = source.slice(start, end < 0 ? start + match[0].length : end + 1);
      const tag = match[1].toLowerCase();
      const classes = snippet.match(/\bclass\s*=\s*\\?(["'])(.*?)\\?\1/)?.[2];
      const inputType = snippet.match(/\btype\s*=\s*\\?["']([\w-]+)\\?["']/)?.[1]?.toLowerCase() || 'text';
      const isSlider = /\brole\s*=\s*\\?["']slider\\?["']/.test(snippet);
      const isField = isSlider || tag === 'select' || tag === 'textarea' || (tag === 'input' && !['button', 'submit', 'reset', 'hidden'].includes(inputType));
      // Every authored link with an href is a control: following it is behaviour a test must exercise.
      // An anchor with an id but no href is a link whose address a script assigns by that id (the backend's
      // schema links on the Sources page, for example); a bare named anchor is only a bookmark.
      const isLink = tag === 'a' && !hasButtonClass(classes) && /\b(?:href|id)\s*=/.test(snippet)
        && !/\brole\s*=\s*\\?["']button\\?["']/.test(snippet);
      if (isLink) { add(start, snippet, 'element', undefined, start + match[0].length, null, 'click', 'link'); continue; }
      if (tag !== 'button' && !/\brole\s*=\s*\\?["']button\\?["']/.test(snippet)
          && !(tag === 'a' && hasButtonClass(classes))
          && !(tag === 'input' && /\btype\s*=\s*\\?["'](?:button|submit|reset)\\?["']/.test(snippet)) && !isField) continue;
      add(start, snippet, 'element', undefined, start + match[0].length, null,
        isField ? 'change' : 'click', isSlider ? 'slider' : isField ? (tag === 'input' ? inputType : tag) : 'button');
    }
  };
  const javascript = (text, offset = 0) => {
    const ast = parse(text, { sourceType: 'unambiguous', allowReturnOutsideFunction: true });
    const anchorButtons = new Set();
    // Anchors the code creates only to start a download (it calls their click() itself) are no user control.
    const programmaticAnchors = new Set();
    walk(ast.program, node => {
      if (!['Program', 'BlockStatement'].includes(node.type)) return;
      // Resolve the common createElement('a') + className idiom in the same lexical block.
      // Keeping declarations local prevents a same-named ordinary link in another function
      // from inheriting a button's coverage obligation.
      const anchors = new Map();
      const anchorCreation = (name, init) => {
        if (name && init?.type === 'CallExpression' && init.callee?.type === 'MemberExpression'
            && init.callee.property?.name === 'createElement' && init.arguments?.[0]?.value === 'a') anchors.set(name, init);
      };
      for (const statement of node.body) {
        for (const declaration of statement.type === 'VariableDeclaration' ? statement.declarations : []) {
          if (declaration.id.type === 'Identifier') anchorCreation(declaration.id.name, declaration.init);
        }
        const assignment = statement.type === 'ExpressionStatement' ? statement.expression : null;
        if (assignment?.type === 'AssignmentExpression' && assignment.left?.type === 'Identifier') {
          anchorCreation(assignment.left.name, assignment.right);
        }
        if (assignment?.type === 'CallExpression' && assignment.callee?.type === 'MemberExpression'
            && assignment.callee.property?.name === 'click' && !assignment.arguments.length) {
          const anchor = anchors.get(assignment.callee.object?.name);
          if (anchor) programmaticAnchors.add(anchor);
        }
        if (assignment?.type === 'AssignmentExpression' && assignment.left?.type === 'MemberExpression'
            && assignment.left.property?.name === 'className' && assignment.right?.type === 'StringLiteral'
            && hasButtonClass(assignment.right.value)) {
          const anchor = anchors.get(assignment.left.object?.name);
          if (anchor) anchorButtons.add(anchor);
        }
      }
    });
    walk(ast.program, node => {
      if (node.type === 'StringLiteral' || node.type === 'TemplateElement') {
        markup(text.slice(node.start, node.end), offset + node.start);
      }
      if (node.type === 'CallExpression' && node.callee?.type === 'MemberExpression'
          && !node.callee.computed && node.callee.property?.name === 'createElement'
          && node.arguments?.[0] && (node.arguments[0].type !== 'StringLiteral'
            || ['button', 'input', 'select', 'textarea'].includes(node.arguments[0].value)
            || (node.arguments[0].value === 'a' && !programmaticAnchors.has(node)))) {
        const tag = node.arguments[0].value;
        const dynamic = node.arguments[0].type !== 'StringLiteral';
        const isField = ['input', 'select', 'textarea'].includes(tag);
        const isLink = tag === 'a' && !anchorButtons.has(node);
        add(offset + node.start, text.slice(node.start, node.end), dynamic ? 'factory-dynamic' : 'factory', offset + node.end,
          undefined, null, dynamic ? 'auto' : isField ? 'change' : 'click', dynamic ? 'dynamic' : isField ? tag : isLink ? 'link' : 'button');
      }
      if (node.type === 'CallExpression' && node.callee?.type === 'MemberExpression'
          && !node.callee.computed && node.callee.property?.name === 'setAttribute'
          && node.arguments?.[0]?.value === 'role' && ['button', 'slider'].includes(node.arguments?.[1]?.value)
          && ['Identifier', 'MemberExpression'].includes(node.callee.object.type)) {
        add(offset + node.start, text.slice(node.start, node.end), 'role', offset + node.end, undefined,
          text.slice(node.callee.object.start, node.callee.object.end), node.arguments[1].value === 'slider' ? 'change' : 'click', node.arguments[1].value);
      }
    });
  };
  if (/\.m?js$/.test(filename)) javascript(source);
  else {
    // Comments and script bodies are excluded from the HTML pass, then executable script bodies
    // are parsed separately so a comment mentioning <button> never becomes a coverage obligation.
    let masked = source.replace(/<!--[\s\S]*?-->/g, match => ' '.repeat(match.length));
    masked = masked.replace(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi, (whole, attrs, body, index) => {
      if (body.trim() && !/type\s*=\s*["'](?:application\/ld\+json|application\/json|importmap)/i.test(attrs)) {
        javascript(body, index + whole.indexOf('>') + 1);
      }
      return ' '.repeat(whole.length);
    });
    markup(masked, 0);
  }
  let code = source;
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    code = code.slice(0, edit.start) + edit.value + code.slice(edit.end);
  }
  return { code, sites };
}

export function sourceFiles(root = frontendRoot, { includeStyles = false } = {}) {
  const files = [];
  const descend = directory => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) descend(full);
      else if (/\.m?js$/.test(entry.name) || (includeStyles && entry.name.endsWith('.css'))) files.push(full);
    }
  };
  descend(path.join(root, 'js'));
  if (includeStyles) descend(path.join(root, 'css'));
  files.push(...htmlPages(root));
  return files.sort();
}

// The coverage server instruments every page it serves, so pages in subfolders (the generated vocabulary)
// belong to the inventory as much as the root pages. Scratch, third-party and dependency folders hold no pages
// of this site.
const NOT_PAGES = new Set(['tmp', 'vendor', 'node_modules']);
export function htmlPages(root = frontendRoot) {
  const pages = [];
  const descend = directory => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) { if (!NOT_PAGES.has(entry.name)) descend(full); }
      else if (entry.name.endsWith('.html')) pages.push(full);
    }
  };
  descend(root);
  return pages.sort();
}

export function sourceInventory(root = frontendRoot) {
  return sourceFiles(root).flatMap(file => instrumentControls(fs.readFileSync(file, 'utf8'), path.relative(root, file)).sites);
}
