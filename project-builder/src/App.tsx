import React, { useState, useEffect, useCallback, useRef, createContext, useContext, useMemo } from 'react';
import { basicSetup, EditorView } from 'codemirror';
import { EditorState, Compartment } from '@codemirror/state';
import { javascriptLanguage } from '@codemirror/lang-javascript';
import { htmlLanguage } from '@codemirror/lang-html';
import { cssLanguage } from '@codemirror/lang-css';
import { jsonLanguage } from '@codemirror/lang-json';
import { markdownLanguage } from '@codemirror/lang-markdown';
import { xmlLanguage } from '@codemirror/lang-xml';
import { oneDarkTheme } from '@codemirror/theme-one-dark';
import { lineNumbers, highlightActiveLineGutter, highlightActiveLine, bracketMatching } from '@codemirror/view';
import { closeBrackets, closeBracketsKeymap } from '@codemirror/closebrackets';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { autocompletion, completionKeymap } from '@codemirror/autocomplete';
import JSZip from 'jszip';

type FileNode = {
  path: string;
  content: string;
  isDirectory: boolean;
  children?: FileNode[];
  modified?: boolean;
};

type Message = {
  role: 'user' | 'assistant';
  content: string;
  timestamp: Date;
  id: string;
};

type Provider = 'openai' | 'anthropic' | 'gemini';

type Framework = 'vanilla' | 'react' | 'vue' | 'svelte' | 'nextjs' | 'express' | 'fullstack-react-express' | 'fullstack-vue-express' | 'fullstack-svelte-express';

type Settings = {
  provider: Provider;
  framework: Framework;
  model: string;
  apiKeys: {
    openai: string;
    anthropic: string;
    gemini: string;
  };
};

type AppState = {
  files: FileNode[];
  conversation: Message[];
  settings: Settings;
  currentFile: string | null;
  isGenerating: boolean;
  error: string | null;
  previewHtml: string | null;
  retryInfo: { attempt: number; maxAttempts: number } | null;
};

const FRAMEWORKS = [
  { value: 'vanilla', label: 'Vanilla HTML/CSS/JS', description: 'Static website', isFullStack: false },
  { value: 'react', label: 'React (Vite)', description: 'React with Vite', isFullStack: false },
  { value: 'vue', label: 'Vue (Vite)', description: 'Vue with Vite', isFullStack: false },
  { value: 'svelte', label: 'Svelte', description: 'Svelte with Vite', isFullStack: false },
  { value: 'nextjs', label: 'Next.js', description: 'React framework', isFullStack: false },
  { value: 'express', label: 'Express', description: 'Node.js backend', isFullStack: false },
  { value: 'fullstack-react-express', label: 'Full-stack (React + Express)', description: 'React + Express', isFullStack: true },
];

const PROVIDERS = [
  { value: 'openai', label: 'OpenAI', models: [{ value: 'gpt-4o', label: 'GPT-4o' }, { value: 'gpt-4o-mini', label: 'GPT-4o Mini' }] },
  { value: 'anthropic', label: 'Anthropic', models: [{ value: 'claude-3-5-sonnet-20241022', label: 'Claude 3.5 Sonnet' }] },
  { value: 'gemini', label: 'Google Gemini', models: [{ value: 'gemini-1.5-pro', label: 'Gemini 1.5 Pro' }] },
];

const API_ENDPOINTS = { openai: 'https://api.openai.com/v1/chat/completions', anthropic: 'https://api.anthropic.com/v1/messages', gemini: 'https://generativelanguage.googleapis.com/v1beta/models' };

function generateId() { return Math.random().toString(36).substring(2, 15); }

function getLanguageFromPath(path) {
  const ext = path.split('.').pop()?.toLowerCase();
  const map = { js: javascriptLanguage, jsx: javascriptLanguage, ts: javascriptLanguage, tsx: javascriptLanguage, html: htmlLanguage, css: cssLanguage, json: jsonLanguage, md: markdownLanguage, vue: htmlLanguage, svelte: htmlLanguage, sh: xmlLanguage };
  return map[ext || ''] || javascriptLanguage;
}

function findFileByPath(nodes, path) {
  for (const node of nodes) {
    if (node.path === path) return node;
    if (node.isDirectory && node.children) {
      const found = findFileByPath(node.children, path);
      if (found) return found;
    }
  }
  return null;
}

function getFlatFileList(nodes) {
  const result = [];
  nodes.forEach(node => {
    if (!node.isDirectory) result.push(node);
    if (node.isDirectory && node.children) result.push(...getFlatFileList(node.children));
  });
  return result;
}

function buildFileTreeFromFlat(flatFiles) {
  const root = [];
  const pathMap = {};
  Object.keys(flatFiles).sort().forEach(path => {
    const parts = path.split('/');
    let currentPath = '';
    let currentParent = root;
    parts.forEach((part, index) => {
      currentPath = currentPath ? currentPath + '/' + part : part;
      const isDir = index < parts.length - 1;
      let node = pathMap[currentPath];
      if (!node) {
        node = { path: currentPath, content: isDir ? '' : flatFiles[path], isDirectory: isDir, children: isDir ? [] : undefined };
        pathMap[currentPath] = node;
        currentParent.push(node);
      }
      if (isDir) currentParent = node.children || [];
    });
  });
  return root;
}

function getAllFilePaths(nodes) {
  const paths = [];
  nodes.forEach(node => {
    paths.push(node.path);
    if (node.isDirectory && node.children) paths.push(...getAllFilePaths(node.children));
  });
  return paths;
}

function countFiles(nodes) {
  return nodes.reduce((acc, node) => {
    if (node.isDirectory && node.children) return acc + 1 + countFiles(node.children);
    return acc + 1;
  }, 0);
}

async function fetchWithRetry(apiFn, maxRetries = 3, baseDelayMs = 1000, onRetry) {
  let lastError;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await apiFn();
    } catch (err) {
      lastError = err;
      const isRetryable = err.name === 'NetworkError' || (err instanceof Error && err.message.includes('Failed to fetch')) || (err instanceof Error && err.message.includes('timeout'));
      if (!isRetryable || attempt === maxRetries) throw err;
      const delay = baseDelayMs * Math.pow(2, attempt - 1);
      if (onRetry) onRetry(attempt, maxRetries);
      await new Promise(res => setTimeout(res, delay));
    }
  }
  throw lastError;
}

function buildSystemPrompt(framework, conversation, projectDescription) {
  const fw = FRAMEWORKS.find(f => f.value === framework);
  const isFullStack = fw?.isFullStack || false;
  const history = conversation.map(m => (m.role === 'user' ? 'User' : 'Assistant') + ': ' + m.content).join('\n\n');
  const request = projectDescription || conversation.length > 0 ? conversation[conversation.length - 1]?.content : 'Create a new web project';
  const deploySection = isFullStack
    ? '- Installs Node.js via nvm\n- Runs npm install and build\n- Installs PM2 globally\n- Starts server with PM2\n- Configures PM2 for reboot\n- Opens firewall ports'
    : '- Installs Node.js via nvm\n- Runs npm install and build\n- Configures Nginx as static server\n- Sets file permissions\n- Opens firewall ports';
  return 'You are an expert full-stack web developer. Generate a complete, production-ready web project.\n\nCRITICAL: Respond ONLY with valid JSON: { projectName, files: [{ path, content }] }\n\nFramework: ' + (fw?.label || framework) + '\nType: ' + (isFullStack ? 'Full-stack' : 'Frontend') + '\n\nMANDATORY FILES: package.json, README.md, deploy.sh, .gitignore\n\nCODE REQUIREMENTS: Production-ready, well-commented, self-contained, runnable after npm install\n\nDEPLOY.SH: ' + deploySection + '\n\nCONVERSATION HISTORY:\n' + history + '\n\nCURRENT REQUEST:\n' + request + '\n\nRespond with complete file set as JSON.';
}

function parseLLMResponse(responseText) {
  try {
    const jsonMatch = responseText.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error('No JSON found');
    const data = JSON.parse(jsonMatch[0]);
    if (!data.files || !Array.isArray(data.files)) throw new Error('Missing files array');
    const flatFiles = {};
    data.files.forEach(f => { if (f.path && f.content !== undefined) flatFiles[f.path] = f.content; });
    return { projectName: data.projectName || 'my-project', files: flatFiles };
  } catch (err) { throw new Error('Failed to parse: ' + err.message); }
}

async function callOpenAI(messages, apiKey, model, onRetry) {
  if (!apiKey) throw new Error('OpenAI API key required');
  const response = await fetchWithRetry(async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 120000);
    try {
      const res = await fetch(API_ENDPOINTS.openai, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
        body: JSON.stringify({ model, messages, temperature: 0.7, max_tokens: 4000, response_format: { type: 'json_object' } }),
        signal: controller.signal
      });
      clearTimeout(timeout);
      return res;
    } catch (err) { clearTimeout(timeout); throw err; }
  }, 3, 1000, onRetry);
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error?.message || errorData.message || 'HTTP error! status: ' + response.status);
  }
  const data = await response.json();
  return data.choices?.[0]?.message?.content || '';
}

async function callAnthropic(messages, apiKey, model, onRetry) {
  if (!apiKey) throw new Error('Anthropic API key required');
  const anthMessages = messages.map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }));
  const response = await fetchWithRetry(async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 120000);
    try {
      const res = await fetch(API_ENDPOINTS.anthropic, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model, max_tokens: 4000, messages: anthMessages }),
        signal: controller.signal
      });
      clearTimeout(timeout);
      return res;
    } catch (err) { clearTimeout(timeout); throw err; }
  }, 3, 1000, onRetry);
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error?.message || errorData.message || 'HTTP error! status: ' + response.status);
  }
  const data = await response.json();
  return data.content?.[0]?.text || data.content || '';
}

async function callGemini(messages, apiKey, model, onRetry) {
  if (!apiKey) throw new Error('Google Gemini API key required');
  const gemMessages = messages.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
  const response = await fetchWithRetry(async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 120000);
    try {
      const url = API_ENDPOINTS.gemini + '/' + model + ':generateContent?key=' + apiKey;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: gemMessages, generationConfig: { temperature: 0.7, maxOutputTokens: 4000 } }),
        signal: controller.signal
      });
      clearTimeout(timeout);
      return res;
    } catch (err) { clearTimeout(timeout); throw err; }
  }, 3, 1000, onRetry);
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error?.message || errorData.message || 'HTTP error! status: ' + response.status);
  }
  const data = await response.json();
  return data.candidates?.[0]?.content?.parts?.[0]?.text || '';
}

async function callLLM(messages, provider, apiKey, model, onRetry) {
  const callers = { openai: callOpenAI, anthropic: callAnthropic, gemini: callGemini };
  const caller = callers[provider];
  if (!caller) throw new Error('Unsupported provider: ' + provider);
  return caller(messages, apiKey, model, onRetry);
}

function bundleForPreview(files) {
  const flatFiles = getFlatFileList(files);
  const htmlFile = flatFiles.find(f => f.path.endsWith('.html'));
  const cssFiles = flatFiles.filter(f => f.path.endsWith('.css'));
  const jsFiles = flatFiles.filter(f => f.path.endsWith('.js') || f.path.endsWith('.jsx') || f.path.endsWith('.ts') || f.path.endsWith('.tsx'));
  if (!htmlFile) return '<!DOCTYPE html><html><body><h1>No HTML file</h1></body></html>';
  let htmlContent = htmlFile.content;
  if (!htmlContent.includes('<html')) htmlContent = '<!DOCTYPE html><html><head><title>Preview</title></head><body>' + htmlContent + '</body></html>';
  cssFiles.forEach(cssFile => {
    const styleTag = '<style>' + cssFile.content + '</style>';
    const headEnd = htmlContent.indexOf('</head>');
    if (headEnd !== -1) htmlContent = htmlContent.slice(0, headEnd) + styleTag + htmlContent.slice(headEnd);
    else htmlContent = htmlContent.replace('<head>', '<head>' + styleTag);
  });
  jsFiles.forEach(jsFile => {
    const scriptTag = '<script>' + jsFile.content + '</script>';
    const bodyEnd = htmlContent.indexOf('</body>');
    if (bodyEnd !== -1) htmlContent = htmlContent.slice(0, bodyEnd) + scriptTag + htmlContent.slice(bodyEnd);
    else htmlContent = htmlContent.replace('<body>', '<body>' + scriptTag);
  });
  return htmlContent;
}

type Action = { type: 'SET_FILES'; payload: FileNode[] } | { type: 'UPDATE_FILE_CONTENT'; payload: { path: string; content: string } } | { type: 'ADD_MESSAGE'; payload: Message } | { type: 'SET_SETTINGS'; payload: Partial<Settings> } | { type: 'SET_CURRENT_FILE'; payload: string | null } | { type: 'SET_GENERATING'; payload: boolean } | { type: 'SET_ERROR'; payload: string | null } | { type: 'SET_PREVIEW_HTML'; payload: string | null } | { type: 'SET_RETRY_INFO'; payload: { attempt: number; maxAttempts: number } | null } | { type: 'CREATE_FILE'; payload: { path: string; isDirectory: boolean } } | { type: 'DELETE_FILE'; payload: string } | { type: 'RENAME_FILE'; payload: { oldPath: string; newPath: string } } | { type: 'RESET' };

const AppContext = createContext<{ state: AppState; dispatch: React.Dispatch<Action>; } | null>(null);

const initialSettings: Settings = {
  provider: (import.meta.env.VITE_DEFAULT_PROVIDER as Provider) || 'openai',
  framework: 'react',
  model: import.meta.env.VITE_DEFAULT_MODEL || 'gpt-4o',
  apiKeys: {
    openai: import.meta.env.VITE_OPENAI_API_KEY || '',
    anthropic: import.meta.env.VITE_ANTHROPIC_API_KEY || '',
    gemini: import.meta.env.VITE_GEMINI_API_KEY || '',
  },
};

const initialState: AppState = {
  files: [],
  conversation: [],
  settings: initialSettings,
  currentFile: null,
  isGenerating: false,
  error: null,
  previewHtml: null,
  retryInfo: null,
};

function appReducer(state: AppState, action: Action): AppState {
  switch (action.type) {
    case 'SET_FILES': return { ...state, files: action.payload, error: null };
    case 'UPDATE_FILE_CONTENT': return { ...state, files: updateFileInTree(state.files, action.payload.path, { content: action.payload.content, modified: true }), error: null };
    case 'ADD_MESSAGE': return { ...state, conversation: [...state.conversation, action.payload], error: null };
    case 'SET_SETTINGS': return { ...state, settings: { ...state.settings, ...action.payload }, error: null };
    case 'SET_CURRENT_FILE': return { ...state, currentFile: action.payload, error: null };
    case 'SET_GENERATING': return { ...state, isGenerating: action.payload };
    case 'SET_ERROR': return { ...state, error: action.payload, isGenerating: false };
    case 'SET_PREVIEW_HTML': return { ...state, previewHtml: action.payload };
    case 'SET_RETRY_INFO': return { ...state, retryInfo: action.payload };
    case 'CREATE_FILE': return { ...state, files: addFileToTree(state.files, action.payload.path, action.payload.isDirectory), error: null };
    case 'DELETE_FILE': return { ...state, files: deleteFileFromTree(state.files, action.payload), currentFile: state.currentFile === action.payload ? null : state.currentFile, error: null };
    case 'RENAME_FILE': return { ...state, files: renameFileInTree(state.files, action.payload.oldPath, action.payload.newPath), currentFile: state.currentFile === action.payload.oldPath ? action.payload.newPath : state.currentFile, error: null };
    case 'RESET': return initialState;
    default: return state;
  }
}

function updateFileInTree(nodes, path, updates) {
  return nodes.map(node => {
    if (node.path === path) return { ...node, ...updates };
    if (node.isDirectory && node.children) return { ...node, children: updateFileInTree(node.children, path, updates) };
    return node;
  });
}

function addFileToTree(nodes, path, isDirectory) {
  const parts = path.split('/');
  const name = parts.pop();
  const parentPath = parts.join('/');
  const newNode = { path, content: '', isDirectory, children: isDirectory ? [] : undefined, modified: false };
  if (!parentPath) return [...nodes, newNode];
  return nodes.map(node => {
    if (node.path === parentPath && node.isDirectory) return { ...node, children: [...(node.children || []), newNode] };
    if (node.isDirectory && node.children) return { ...node, children: addFileToTree(node.children, path, isDirectory) };
    return node;
  });
}

function deleteFileFromTree(nodes, path) {
  return nodes.map(node => {
    if (node.path === path) return null;
    if (node.isDirectory && node.children) return { ...node, children: deleteFileFromTree(node.children, path) };
    return node;
  }).filter(Boolean) as FileNode[];
}

function renameFileInTree(nodes, oldPath, newPath) {
  return nodes.map(node => {
    if (node.path === oldPath) return { ...node, path: newPath };
    if (node.isDirectory && node.children) return { ...node, children: renameFileInTree(node.children, oldPath, newPath) };
    return node;
  });
}

function FileTree() {
  const { state, dispatch } = useContext(AppContext)!;
  const [expandedDirs, setExpandedDirs] = useState(new Set<string>());
  const [newFilePath, setNewFilePath] = useState('');
  const [showNewFileInput, setShowNewFileInput] = useState(false);
  const [renamingPath, setRenamingPath] = useState(null);
  const [renameValue, setRenameValue] = useState('');

  const toggleDir = useCallback(path => {
    setExpandedDirs(prev => {
      const newSet = new Set(prev);
      if (newSet.has(path)) newSet.delete(path); else newSet.add(path);
      return newSet;
    });
  }, []);

  const handleSelectFile = useCallback((path, e) => {
    if (e) e.stopPropagation();
    dispatch({ type: 'SET_CURRENT_FILE', payload: path });
  }, [dispatch]);

  const handleCreateFile = useCallback(() => {
    if (!newFilePath.trim()) return;
    const cleanPath = newFilePath.trim().replace(/^\/+|\/+$/g, '');
    if (!cleanPath) return;
    const isDirectory = cleanPath.endsWith('/');
    const allPaths = getAllFilePaths(state.files);
    if (allPaths.includes(cleanPath)) { alert('File already exists'); return; }
    dispatch({ type: 'CREATE_FILE', payload: { path: cleanPath, isDirectory } });
    if (!isDirectory) dispatch({ type: 'SET_CURRENT_FILE', payload: cleanPath });
    setNewFilePath('');
    setShowNewFileInput(false);
  }, [newFilePath, state.files, dispatch]);

  const handleDeleteFile = useCallback((path, e) => {
    e.stopPropagation();
    const fileNode = findFileByPath(state.files, path);
    if (!fileNode) return;
    const isDir = fileNode.isDirectory;
    const count = isDir && fileNode.children ? countFiles(fileNode.children) + 1 : 1;
    if (window.confirm('Delete ' + path + '? ' + (isDir ? 'This will delete ' + count + ' item' + (count > 1 ? 's' : '') + '. ' : '') + 'This cannot be undone.')) {
      dispatch({ type: 'DELETE_FILE', payload: path });
    }
  }, [state.files, dispatch]);

  const startRename = useCallback((path, e) => { e.stopPropagation(); setRenamingPath(path); setRenameValue(path.split('/').pop() || path); }, []);

  const confirmRename = useCallback((oldPath) => {
    if (!renameValue.trim()) return;
    const parts = oldPath.split('/'); parts.pop();
    const parentPath = parts.join('/');
    const newPath = parentPath ? parentPath + '/' + renameValue : renameValue;
    const allPaths = getAllFilePaths(state.files);
    if (allPaths.includes(newPath) && newPath !== oldPath) { alert('Already exists'); return; }
    dispatch({ type: 'RENAME_FILE', payload: { oldPath, newPath } });
    setRenamingPath(null); setRenameValue('');
  }, [renameValue, state.files, dispatch]);

  const renderTree = useCallback((nodes, depth = 0) => {
    return nodes.map(node => {
      const isExpanded = expandedDirs.has(node.path);
      const isSelected = state.currentFile === node.path;
      const hasChildren = node.isDirectory && node.children && node.children.length > 0;
      const name = node.path.split('/').pop() || node.path;
      return (
        <div key={node.path} style={{ paddingLeft: depth * 16 + 'px' }}>
          <div className={'flex items-center justify-between p-1 rounded hover:bg-gray-700 cursor-pointer ' + (isSelected ? 'bg-gray-600' : '')} onClick={e => { if (node.isDirectory) toggleDir(node.path); else handleSelectFile(node.path, e); }}>
            <div className="flex items-center flex-1 min-w-0">
              {node.isDirectory ? <span className="text-blue-400 mr-1">{hasChildren ? (isExpanded ? '📂' : '📁') : '📁'}</span> : <span className="text-gray-400 mr-1">📄</span>}
              <span className="text-sm truncate flex-1">
                {renamingPath === node.path ? <input type="text" value={renameValue} onChange={e => setRenameValue(e.target.value)} onClick={e => e.stopPropagation()} onKeyDown={e => { if (e.key === 'Enter') confirmRename(node.path); if (e.key === 'Escape') { setRenamingPath(null); setRenameValue(''); } }} autoFocus className="bg-gray-800 text-white px-1 rounded w-full outline-none" /> : name}
              </span>
              {node.modified && <span className="text-yellow-400 text-xs ml-1">•</span>}
            </div>
            <div className="flex items-center space-x-1 opacity-0 group-hover:opacity-100">
              {!node.isDirectory && <><button onClick={e => startRename(node.path, e)} className="text-gray-400 hover:text-white text-xs p-1" title="Rename">✏️</button><button onClick={e => handleDeleteFile(node.path, e)} className="text-gray-400 hover:text-red-400 text-xs p-1" title="Delete">🗑️</button></>}
              {node.isDirectory && <button onClick={e => { e.stopPropagation(); setNewFilePath(node.path + '/'); setShowNewFileInput(true); }} className="text-gray-400 hover:text-green-400 text-xs p-1" title="Add file">+</button>}
            </div>
          </div>
          {node.isDirectory && hasChildren && isExpanded && <div>{renderTree(node.children || [], depth + 1)}</div>}
        </div>
      );
    });
  }, [expandedDirs, state.currentFile, renamingPath, renameValue, toggleDir, handleSelectFile, startRename, confirmRename, handleDeleteFile, state.files]);

  return (
    <div className="h-full bg-gray-900 border-r border-gray-700 flex flex-col">
      <div className="p-2 border-b border-gray-700"><button onClick={() => { setShowNewFileInput(true); setNewFilePath(''); }} className="flex items-center gap-1 text-gray-300 hover:text-white text-sm p-1 rounded hover:bg-gray-800"><span>+</span><span>New File</span></button></div>
      {showNewFileInput && <div className="p-2 border-b border-gray-700"><input type="text" value={newFilePath} onChange={e => setNewFilePath(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') handleCreateFile(); if (e.key === 'Escape') { setShowNewFileInput(false); setNewFilePath(''); } }} placeholder="Enter file path" className="w-full bg-gray-800 text-white p-2 rounded text-sm outline-none" autoFocus /></div>}
      <div className="flex-1 overflow-y-auto p-1">{state.files.length > 0 ? renderTree(state.files) : <div className="text-gray-500 text-sm p-4 text-center">No files yet. Generate a project to get started.</div>}</div>
    </div>
  );
}

function CodeEditor() {
  const { state, dispatch } = useContext(AppContext)!;
  const editorRef = useRef(null);
  const editorViewRef = useRef(null);
  const languageConfig = useRef(new Compartment());

  const currentFile = useMemo(() => state.currentFile ? findFileByPath(state.files, state.currentFile) : null, [state.currentFile, state.files]);

  const handleContentChange = useCallback((newContent) => {
    if (state.currentFile) {
      dispatch({ type: 'UPDATE_FILE_CONTENT', payload: { path: state.currentFile, content: newContent } });
    }
  }, [state.currentFile, dispatch]);

  useEffect(() => {
    if (!editorRef.current || !currentFile) return;
    const lang = getLanguageFromPath(state.currentFile || '');
    const extensions = [basicSetup, lineNumbers(), highlightActiveLineGutter(), highlightActiveLine(), bracketMatching(), closeBrackets(), autocompletion(), EditorView.updateListener.of(update => {
      if (update.docChanged && state.currentFile) handleContentChange(update.state.doc.toString());
    }), languageConfig.current.of(lang), oneDarkTheme, ...defaultKeymap, ...closeBracketsKeymap, ...completionKeymap, ...historyKeymap, history()];
    const newView = new EditorView({ state: EditorState.create({ doc: currentFile.content, extensions }), parent: editorRef.current });
    editorViewRef.current = newView;
    return () => newView.destroy();
  }, [currentFile, state.currentFile, handleContentChange]);

  useEffect(() => {
    if (!editorViewRef.current || !currentFile) return;
    const currentContent = editorViewRef.current.state.doc.toString();
    if (currentContent !== currentFile.content) {
      editorViewRef.current.dispatch({ changes: { from: 0, to: currentContent.length, insert: currentFile.content } });
    }
  }, [currentFile]);

  useEffect(() => {
    if (!editorViewRef.current) return;
    const lang = getLanguageFromPath(state.currentFile || '');
    editorViewRef.current.dispatch({ effects: languageConfig.current.reconfigure(lang) });
  }, [state.currentFile]);

  if (!currentFile) return <div className="flex-1 bg-gray-900 flex items-center justify-center"><div className="text-gray-500 text-center"><div className="text-4xl mb-2">📄</div><div>Select a file to edit</div></div></div>;

  return <div className="flex-1 bg-gray-900 relative"><div className="absolute top-0 left-0 right-0 h-8 bg-gray-800 border-b border-gray-700 flex items-center px-3"><span className="text-gray-400 text-sm truncate">{currentFile.path}</span></div><div ref={editorRef} className="h-full w-full pt-8" /></div>;
}

function ChatPanel() {
  const { state, dispatch } = useContext(AppContext)!;
  const [inputValue, setInputValue] = useState('');
  const messagesEndRef = useRef(null);

  const scrollToBottom = useCallback(() => messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }), []);
  useEffect(() => scrollToBottom(), [state.conversation, state.isGenerating, scrollToBottom]);

  const handleSend = async () => {
    if (!inputValue.trim() || state.isGenerating) return;
    const userMessage: Message = { role: 'user', content: inputValue.trim(), timestamp: new Date(), id: generateId() };
    dispatch({ type: 'ADD_MESSAGE', payload: userMessage });
    dispatch({ type: 'SET_GENERATING', payload: true });
    dispatch({ type: 'SET_ERROR', payload: null });
    dispatch({ type: 'SET_RETRY_INFO', payload: null });
    setInputValue('');

    try {
      const systemPrompt = buildSystemPrompt(state.settings.framework, state.conversation, inputValue.trim());
      const messagesForLLM = [{ role: 'system', content: systemPrompt }, ...state.conversation.map(m => ({ role: m.role, content: m.content })), { role: 'user', content: inputValue.trim() }];
      const apiKey = state.settings.apiKeys[state.settings.provider];
      if (!apiKey) throw new Error('API key for ' + PROVIDERS.find(p => p.value === state.settings.provider)?.label + ' is required');

      const response = await callLLM(messagesForLLM, state.settings.provider, apiKey, state.settings.model, (attempt, maxRetries) => {
        dispatch({ type: 'SET_RETRY_INFO', payload: { attempt, maxAttempts: maxRetries } });
      });

      const assistantMessage: Message = { role: 'assistant', content: response, timestamp: new Date(), id: generateId() };
      dispatch({ type: 'ADD_MESSAGE', payload: assistantMessage });

      try {
        const { files: flatFiles } = parseLLMResponse(response);
        const newFiles = buildFileTreeFromFlat(flatFiles);
        dispatch({ type: 'SET_FILES', payload: newFiles });
        const firstFile = findFirstFile(newFiles);
        if (firstFile) dispatch({ type: 'SET_CURRENT_FILE', payload: firstFile.path });
      } catch (parseError) {
        dispatch({ type: 'SET_ERROR', payload: 'Failed to parse response: ' + parseError.message });
      }
    } catch (err) {
      let errorMessage = 'An error occurred';
      if (err instanceof Error) {
        const msg = err.message.toLowerCase();
        if (msg.includes('401') || msg.includes('invalid') || msg.includes('unauthorized')) errorMessage = 'Invalid API key. Please check your API key.';
        else if (msg.includes('429') || msg.includes('rate limit')) errorMessage = 'Rate limit exceeded. Please wait and try again.';
        else if (msg.includes('network') || msg.includes('fetch') || msg.includes('timeout')) errorMessage = 'Network error. Please check your connection.';
        else if (msg.includes('api key is required')) errorMessage = err.message;
        else errorMessage = err.message;
      }
      dispatch({ type: 'SET_ERROR', payload: errorMessage });
    } finally {
      dispatch({ type: 'SET_GENERATING', payload: false });
    }
  };

  const findFirstFile = (nodes) => {
    for (const node of nodes) {
      if (!node.isDirectory) return node;
      if (node.isDirectory && node.children) {
        const found = findFirstFile(node.children);
        if (found) return found;
      }
    }
    return null;
  };

  const handleKeyDown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend(); } };

  const getErrorColor = (error) => {
    if (!error) return '';
    if (error.includes('API key') || error.includes('Invalid')) return 'bg-red-900/50 border-red-700 text-red-400';
    if (error.includes('Rate limit') || error.includes('429')) return 'bg-yellow-900/50 border-yellow-700 text-yellow-400';
    if (error.includes('Network')) return 'bg-blue-900/50 border-blue-700 text-blue-400';
    return 'bg-gray-800 border-gray-600 text-gray-300';
  };

  return (
    <div className="bg-gray-800 border-l border-gray-700 flex flex-col h-full">
      <div className="p-4 border-b border-gray-700">
        <h3 className="text-white font-semibold text-lg">Project Description</h3>
        <p className="text-gray-400 text-sm mt-1">Describe the web project you want to build.</p>
      </div>
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {state.conversation.length === 0 && !state.isGenerating && <div className="text-gray-500 text-sm text-center py-8"><div className="text-3xl mb-2">💬</div><div>Start by describing your project</div></div>}
        {state.conversation.map(msg => (
          <div key={msg.id} className={'flex ' + (msg.role === 'user' ? 'justify-end' : 'justify-start')}>
            <div className={'max-w-[85%] p-3 rounded-lg ' + (msg.role === 'user' ? 'bg-blue-600 text-white rounded-br-none' : 'bg-gray-700 text-gray-200 rounded-bl-none')}>
              <div className="text-xs text-gray-400 mb-1">{msg.role === 'user' ? 'You' : 'AI Assistant'}</div>
              <div className="text-sm whitespace-pre-wrap break-words">{msg.content.length > 1000 ? <details><summary className="cursor-pointer">{msg.content.substring(0, 500)}...</summary><div className="mt-2 p-2 bg-gray-800 rounded">{msg.content}</div></details> : msg.content}</div>
              <div className="text-xs text-gray-500 mt-1">{msg.timestamp.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>
            </div>
          </div>
        ))}
        {state.isGenerating && <div className="flex justify-start"><div className="bg-gray-700 p-3 rounded-lg rounded-bl-none min-w-[200px]"><div className="text-xs text-gray-400 mb-1">AI Assistant</div><div className="text-sm text-gray-300">{state.retryInfo ? 'Retrying... attempt ' + state.retryInfo.attempt + ' of ' + state.retryInfo.maxAttempts : 'Generating project files...'}</div><div className="mt-2"><div className="animate-spin rounded-full h-4 w-4 border-b-2 border-blue-400 mx-auto" /></div></div></div>}
        {state.error && <div className={'p-3 rounded border ' + getErrorColor(state.error)}><div className="text-sm">{state.error}</div><button onClick={() => dispatch({ type: 'SET_ERROR', payload: null })} className="mt-2 text-xs hover:underline">Dismiss</button></div>}
        <div ref={messagesEndRef} />
      </div>
      <div className="p-4 border-t border-gray-700">
        <div className="flex gap-2">
          <input type="text" value={inputValue} onChange={e => setInputValue(e.target.value)} onKeyDown={handleKeyDown} placeholder="Describe your project..." disabled={state.isGenerating} className="flex-1 bg-gray-700 text-white p-3 rounded-l border border-gray-600 focus:outline-none focus:border-blue-500 disabled:opacity-50 disabled:cursor-not-allowed" />
          <button onClick={handleSend} disabled={!inputValue.trim() || state.isGenerating} className="bg-blue-600 hover:bg-blue-700 disabled:bg-blue-800 text-white px-4 py-3 rounded-r whitespace-nowrap transition-colors">{state.isGenerating ? 'Generating...' : 'Generate'}</button>
        </div>
        <div className="mt-2 text-xs text-gray-500 text-center">Press Enter to send, Shift+Enter for new line</div>
      </div>
    </div>
  );
}

function TopBar() {
  const { state, dispatch } = useContext(AppContext)!;
  const [showSettings, setShowSettings] = useState(false);

  const handleDownload = useCallback(() => {
    if (state.files.length === 0) { alert('No files to download. Generate a project first.'); return; }
    const zip = new JSZip();
    const addFilesToZip = (nodes, currentPath = '') => {
      nodes.forEach(node => {
        if (!node.isDirectory) {
          const filePath = currentPath ? currentPath + '/' + (node.path.split('/').pop() || node.path) : node.path;
          zip.file(filePath, node.content);
        }
        if (node.isDirectory && node.children) {
          const dirPath = currentPath ? currentPath + '/' + (node.path.split('/').pop() || node.path) : node.path;
          addFilesToZip(node.children, dirPath);
        }
      });
    };
    addFilesToZip(state.files);
    let projectName = 'my-project';
    if (state.conversation.length > 0) {
      const firstMsg = state.conversation[0].content;
      projectName = firstMsg.split('\n')[0].substring(0, 50).replace(/[^a-z0-9]/gi, '-').toLowerCase().replace(/^-+|-+$/g, '');
    }
    zip.generateAsync({ type: 'blob' }).then(content => {
      const url = URL.createObjectURL(content);
      const a = document.createElement('a');
      a.href = url;
      a.download = projectName + '-' + Date.now() + '.zip';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    });
  }, [state.files, state.conversation]);

  const handlePreview = useCallback(() => {
    if (state.files.length === 0) { alert('No files to preview.'); return; }
    const html = bundleForPreview(state.files);
    dispatch({ type: 'SET_PREVIEW_HTML', payload: html });
  }, [state.files, dispatch]);

  const handleSaveApiKey = useCallback((provider, value) => {
    localStorage.setItem('projectBuilder_apiKey_' + provider, value);
    dispatch({ type: 'SET_SETTINGS', payload: { apiKeys: { ...state.settings.apiKeys, [provider]: value } } });
  }, [state.settings.apiKeys, dispatch]);

  const loadSavedKeys = useCallback(() => {
    PROVIDERS.forEach(p => {
      const savedKey = localStorage.getItem('projectBuilder_apiKey_' + p.value);
      if (savedKey && savedKey !== state.settings.apiKeys[p.value]) {
        dispatch({ type: 'SET_SETTINGS', payload: { apiKeys: { ...state.settings.apiKeys, [p.value]: savedKey } } });
      }
    });
  }, [state.settings.apiKeys, dispatch]);

  useEffect(() => loadSavedKeys(), [loadSavedKeys]);

  const getFrameworkLabel = value => FRAMEWORKS.find(f => f.value === value)?.label || value;
  const getProviderLabel = value => PROVIDERS.find(p => p.value === value)?.label || value;

  return (
    <>{
      <div className="bg-gray-800 border-b border-gray-700 px-4 py-2 flex items-center justify-between">
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2">
            <span className="text-white font-semibold text-lg">Project Builder</span>
          </div>
          <select value={state.settings.framework} onChange={e => dispatch({ type: 'SET_SETTINGS', payload: { framework: e.target.value } })} disabled={state.isGenerating} className="bg-gray-700 text-white p-2 rounded border border-gray-600 focus:outline-none focus:border-blue-500">
            {FRAMEWORKS.map(fw => <option key={fw.value} value={fw.value}>{fw.label}</option>)}
          </select>
          <select value={state.settings.provider} onChange={e => dispatch({ type: 'SET_SETTINGS', payload: { provider: e.target.value } })} disabled={state.isGenerating} className="bg-gray-700 text-white p-2 rounded border border-gray-600 focus:outline-none focus:border-blue-500">
            {PROVIDERS.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
          </select>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => setShowSettings(true)} className="p-2 text-gray-400 hover:text-white hover:bg-gray-700 rounded" title="Settings">⚙️</button>
          <button onClick={handlePreview} disabled={state.files.length === 0} className="p-2 text-gray-400 hover:text-white disabled:opacity-50 rounded hover:bg-gray-700" title="Preview">👁️</button>
          <button onClick={handleDownload} disabled={state.files.length === 0} className="bg-blue-600 hover:bg-blue-700 disabled:bg-blue-800 text-white px-4 py-2 rounded flex items-center gap-1">📦 Download</button>
        </div>
      </div>
      {showSettings && <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4"><div className="bg-gray-800 rounded-lg p-6 max-w-lg w-full max-h-[80vh] overflow-y-auto"><div className="flex justify-between items-center mb-4"><h2 className="text-white text-xl font-semibold">Settings</h2><button onClick={() => setShowSettings(false)} className="text-gray-400 hover:text-white text-xl">✕</button></div><div className="space-y-4"><div><h3 className="text-white text-sm font-medium mb-2">LLM Provider API Keys</h3><p className="text-gray-400 text-xs mb-4">Your API keys are stored locally in your browser and are never sent to our servers.</p>{PROVIDERS.map(provider => <div key={provider.value} className="mb-3"><label className="block text-gray-300 text-sm mb-1">{provider.label}</label><div className="flex gap-2"><input type="password" value={state.settings.apiKeys[provider.value]} onChange={e => handleSaveApiKey(provider.value, e.target.value)} placeholder={'Enter ' + provider.value + ' API key'} className="flex-1 bg-gray-700 text-white p-2 rounded border border-gray-600 focus:outline-none focus:border-blue-500" />{state.settings.apiKeys[provider.value] && <button onClick={() => handleSaveApiKey(provider.value, '')} className="text-gray-400 hover:text-red-400 px-2">✕</button>}</div></div>))}</div><div className="mt-6 flex justify-end"><button onClick={() => setShowSettings(false)} className="bg-gray-700 hover:bg-gray-600 text-white px-4 py-2 rounded">Close</button></div></div></div>}
    }</>
  );
}

function PreviewPanel() {
  const { state, dispatch } = useContext(AppContext)!;
  const handleClose = useCallback(() => dispatch({ type: 'SET_PREVIEW_HTML', payload: null }), [dispatch]);
  if (!state.previewHtml) return null;
  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
      <div className="bg-gray-800 rounded-lg p-4 max-w-4xl w-full max-h-[90vh] flex flex-col">
        <div className="flex justify-between items-center mb-4">
          <h2 className="text-white text-lg font-semibold">Static Preview</h2>
          <button onClick={handleClose} className="text-gray-400 hover:text-white text-xl">✕</button>
        </div>
        <div className="flex-1 overflow-hidden border border-gray-600 rounded">
          <iframe srcDoc={state.previewHtml} className="w-full h-full border-none" sandbox="allow-scripts allow-same-origin allow-popups" title="Project Preview" />
        </div>
        <div className="mt-4 p-3 bg-gray-900 rounded border border-gray-700">
          <p className="text-gray-400 text-sm text-center"><span className="font-medium">Note:</span> This is a static preview only. Backend functionality is not executed.</p>
        </div>
      </div>
    </div>
  );
}

function AppProvider({ children }) {
  const [state, dispatch] = React.useReducer(appReducer, initialState);
  return <AppContext.Provider value={{ state, dispatch }}>{children}</AppContext.Provider>;
}

function findFirstFile(nodes) {
  for (const node of nodes) {
    if (!node.isDirectory) return node;
    if (node.isDirectory && node.children) {
      const found = findFirstFile(node.children);
      if (found) return found;
    }
  }
  return null;
}

function App() {
  return (
    <AppProvider>
      <div className="h-screen w-full bg-gray-900 text-white flex flex-col">
        <TopBar />
        <div className="flex-1 flex overflow-hidden">
          <div className="w-64 h-full flex-shrink-0"><FileTree /></div>
          <div className="flex-1 flex flex-col overflow-hidden">
            <div className="flex-1 overflow-hidden"><CodeEditor /></div>
            <div className="h-96 border-t border-gray-700"><ChatPanel /></div>
          </div>
        </div>
        <PreviewPanel />
      </div>
    </AppProvider>
  );
}

export default App;