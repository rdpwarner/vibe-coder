import React, { useState, useEffect } from 'react';
import Editor from '@monaco-editor/react';
import './App.css';

const App: React.FC = () => {
  // Load code from URL hash (e.g., #12345)
  const loadCodeFromHash = (): string => {
    const hash = window.location.hash.substring(1);
    if (hash) {
      try {
        const decoded = atob(hash);
        return decoded || defaultCode;
      } catch (e) {
        return defaultCode;
      }
    }
    return defaultCode;
  };

  const defaultCode = `<!DOCTYPE html>
<html>
<head>
  <title>Vibe Coder</title>
  <style>
    body {
      font-family: Arial, sans-serif;
      background: #f0f0f0;
      margin: 0;
      padding: 20px;
    }
    h1 {
      color: #ff6b6b;
    }
  </style>
</head>
<body>
  <h1>Hello, Vibe Coder! 🎨</h1>
  <p>Start coding to see changes live.</p>
</body>
</html>`;

  const [code, setCode] = useState<string>(loadCodeFromHash());

  // Update URL hash when code changes
  useEffect(() => {
    const encoded = btoa(code);
    window.location.hash = encoded;
  }, [code]);

  const [previewUrl, setPreviewUrl] = useState<string>('');

  // Update preview when code changes
  useEffect(() => {
    const blob = new Blob([code], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [code]);

  return (
    <div className="App">
      <div className="editor-container">
        <Editor
          height="100vh"
          defaultLanguage="html"
          value={code}
          onChange={(value) => setCode(value || '')}
          theme="vs-dark"
          options={{ minimap: { enabled: false } }}
        />
      </div>
      <div className="preview-container">
        <iframe
          src={previewUrl}
          title="Preview"
          className="preview-iframe"
        />
      </div>
    </div>
  );
};

export default App;