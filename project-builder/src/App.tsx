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

// ============================================
// Types
// ============================================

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

type Framework = 
  | 'vanilla'
  | 'react'
  | 'vue' 
  | 'svelte'
  | 'nextjs'
  | 'express'
  | 'fullstack-react-express'
  | 'fullstack-vue-express'
  | 'fullstack-svelte-express';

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

// ============================================
// Constants
// ============================================

const FRAMEWORKS: { value: Framework; label: string; description: string; isFullStack: boolean }[] = [
  { value: 'vanilla', label: 'Vanilla HTML/CSS/JS', description: 'Static website', isFullStack: false },
  { value: 'react', label: 'React (Vite)', description: 'React with Vite', isFullStack: false },
  { value: 'vue', label: 'Vue (Vite)', description: 'Vue with Vite', isFullStack: false },
  { value: 'svelte', label: 'Svelte', description: 'Svelte with Vite', isFullStack: false },
  { value: 'nextjs', label: 'Next.js', description: 'React framework', isFullStack: false },
  { value: 'express', label: 'Express', description: 'Node.js backend', isFullStack: false },
  { value: 'fullstack-react-express', label: 'Full-stack (React + Express)', description: 'React frontend + Express backend', isFullStack: true },
  { value: 'fullstack-vue-express', label: 'Full-stack (Vue + Express)', description: 'Vue frontend + Express backend', isFullStack: true },
  { value: 'fullstack-svelte-express', label: 'Full-stack (Svelte + Express)', description: 'Svelte frontend + Express backend', isFullStack: true },
];

const PROVIDERS: { value: Provider; label: string; models: { value: string; label: string }[] }[] = [
  {
    value: 'openai',
    label: 'OpenAI',
    models: [
      { value: 'gpt-4o', label: 'GPT-4o' },
      { value: 'gpt-4o-mini', label: 'GPT-4o Mini' },
      { value: 'gpt-4-turbo', label: 'GPT-4 Turbo' },
      { value: 'gpt-3.5-turbo', label: 'GPT-3.5 Turbo' },
    ],
  },
  {
    value: 'anthropic',
    label: 'Anthropic',
    models: [
      { value: 'claude-3-5-sonnet-20241022', label: 'Claude 3.5 Sonnet' },
      { value: 'claude-3-opus-20240229', label: 'Claude 3 Opus' },
      { value: 'claude-3-sonnet-20240229', label: 'Claude 3 Sonnet' },
    ],
  },
  {
    value: 'gemini',
    label: 'Google Gemini',
    models: [
      { value: 'gemini-1.5-pro', label: 'Gemini 1.5 Pro' },
      { value: 'gemini-1.5-flash', label: 'Gemini 1.5 Flash' },
    ],
  },
];

const API_ENDPOINTS: Record<Provider, string> = {
  openai: 'https://api.openai.com/v1/chat/completions',
  anthropic: 'https://api.anthropic.com/v1/messages',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/models',
};

// ============================================
// Utility Functions
// ============================================

function generateId(): string {
  return Math.random().toString(36).substring(2, 15);
}

function getLanguageFromPath(path: string): any {
  const extension = path.split('.').pop()?.toLowerCase();
  const langMap: Record<string, any> = {
    js: javascriptLanguage,
    jsx: javascriptLanguage,
    ts: javascriptLanguage,
    tsx: javascriptLanguage,
    html: htmlLanguage,
    css: cssLanguage,
    json: jsonLanguage,
    md: markdownLanguage,
    vue: htmlLanguage,
    svelte: htmlLanguage,
    sh: xmlLanguage,
  };
  return langMap[extension || ''] || javascriptLanguage;
}

function findFileByPath(nodes: FileNode[], path: string): FileNode | null {
  for (const node of nodes) {
    if (node.path === path) return node;
    if (node.isDirectory && node.children) {
      const found = findFileByPath(node.children, path);
      if (found) return found;
    }
  }
  return null;
}

function getFlatFileList(nodes: FileNode[]): FileNode[] {
  const result: FileNode[] = [];
  nodes.forEach((node) => {
    if (!node.isDirectory) result.push(node);
    if (node.isDirectory && node.children) {
      result.push(...getFlatFileList(node.children));
    }
  });
  return result;
}

function buildFileTreeFromFlat(flatFiles: Record<string, string>): FileNode[] {
  const root: FileNode[] = [];
  const pathMap: Record<string, FileNode> = {};
  
  Object.keys(flatFiles).sort().forEach((path) => {
    const parts = path.split('/');
    let currentPath = '';
    let currentParent = root;
    
    parts.forEach((part, index) => {
      currentPath = currentPath ? "${currentPath}/${part}" : part;
      const isDir = index < parts.length - 1;
      
      let node = pathMap[currentPath];
      if (!node) {
        node = {
          path: currentPath,
          content: isDir ? '' : flatFiles[path],
          isDirectory: isDir,
          children: isDir ? [] : undefined,
        };
        pathMap[currentPath] = node;
        currentParent.push(node);
      }
      
      if (isDir) {
        currentParent = node.children || [];
      }
    });
  });
  
  return root;
}

function getAllFilePaths(nodes: FileNode[]): string[] {
  const paths: string[] = [];
  nodes.forEach((node) => {
    paths.push(node.path);
    if (node.isDirectory && node.children) {
      paths.push(...getAllFilePaths(node.children));
    }
  });
  return paths;
}

function countFiles(nodes: FileNode[]): number {
  return nodes.reduce((acc, node) => {
    if (node.isDirectory && node.children) {
      return acc + 1 + countFiles(node.children);
    }
    return acc + 1;
  }, 0);
}