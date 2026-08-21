# Project Builder

AI-powered web project generator - similar to bolt.new

Generate complete, production-ready web projects by describing what you want to build.

## Features

- Multi-Provider AI Support: OpenAI (GPT-4o), Anthropic (Claude 3.5 Sonnet), Google Gemini
- Framework Selection: Vanilla JS, React, Vue, Svelte, Next.js, Express, Full-stack combinations
- Multi-Turn Conversation: Maintain full context across all messages
- File Tree Management: Create, read, update, delete, rename files
- Code Editor: Syntax highlighting with CodeMirror 6
- Static Preview: Preview HTML/CSS/JS in sandboxed iframe
- Client-Side ZIP Download: No server storage
- Deployment Scripts: Automatic generation of Linux-compatible deploy.sh
- Automatic Retry Logic: Exponential backoff for transient API errors
- Dark Theme: Professional dark UI with Tailwind CSS

## Quick Start

### 1. Install Dependencies

cd project-builder
npm install

### 2. Configure API Keys

cp .env.example .env

Edit .env and add your API keys from:
- OpenAI: https://platform.openai.com/account/api-keys
- Anthropic: https://console.anthropic.com/settings/keys
- Google Gemini: https://aistudio.google.com/app/apikey

### 3. Run the Application

npm run dev

Open http://localhost:3000 in your browser.

## Usage

### Generate a Project

1. Select framework from dropdown (React, Vue, Express, etc.)
2. Select LLM provider (OpenAI, Anthropic, or Google Gemini)
3. Describe your project in the chat panel
4. Click Generate or press Enter

Example prompts:
- Create a React e-commerce site with product listing, cart, and checkout pages
- Build a full-stack blog with Express backend and React frontend with user authentication
- Generate a vanilla HTML/CSS/JS portfolio website with responsive design

### Manage Files

- Navigate your project structure in the left file tree panel
- Click New File button to create new files or directories
- Click any file in the tree to open it in the editor
- Use the rename and delete buttons that appear on hover
- Modified files are marked with a dot indicator

### Preview Your Project

Click the Preview button to see a static preview of your HTML/CSS/JS files in an iframe.

Note: Backend functionality (Node.js/Express) is not executed in preview mode.

### Download Your Project

Click Download ZIP to get a complete zip archive of all generated files.

## Project Structure

Generated projects include all necessary files:

my-project/
├── src/
│   ├── App.jsx
│   ├── main.jsx
│   └── styles.css
├── public/
│   └── index.html
├── package.json
├── README.md
├── deploy.sh
└── .gitignore

Full-stack projects include both client/ and server/ directories.

## Deployment

Each generated project includes a deploy.sh script tailored to your selected framework.

### For Static/Frontend Projects:
- Installs system dependencies (curl, build-essential)
- Installs Node.js and npm using nvm
- Runs npm install and npm run build
- Installs and configures Nginx as static file server
- Writes Nginx virtual host configuration
- Sets correct file permissions
- Enables the Nginx site and restarts Nginx
- Optionally opens firewall ports (80, 443, 22) with UFW
- Includes comments explaining every step

### For Full-Stack Projects:
- Installs system dependencies (curl, build-essential)
- Installs Node.js and npm using nvm
- Runs npm install in project directory
- Runs npm run build for the frontend
- Installs PM2 globally
- Starts the server with PM2
- Configures PM2 to restart on reboot (pm2 startup, pm2 save)
- Optionally configures Nginx as reverse proxy
- Optionally opens firewall ports (80, 443, 22) with UFW
- Includes comments explaining every step

To deploy your project:

chmod +x deploy.sh
./deploy.sh

## Privacy and Security

Your privacy is our priority:

- API Keys: Stored only in your browser localStorage, never sent to any server
- Project Files: Generated entirely client-side, never uploaded or stored remotely
- No Tracking: No analytics, telemetry, or data collection
- Open Source: All code is visible and auditable

## Technology Stack

- Frontend: React 18 + TypeScript + Vite
- Styling: Tailwind CSS (dark theme)
- State Management: React Context API + useReducer
- Code Editor: CodeMirror 6 with language packages
- File Packaging: JSZip (client-side)
- LLM Integration: OpenAI, Anthropic, Google Gemini APIs

## Configuration

### Environment Variables

Create a .env file based on .env.example:

VITE_DEFAULT_PROVIDER=openai
VITE_OPENAI_API_KEY=your_key
VITE_ANTHROPIC_API_KEY=your_key
VITE_GEMINI_API_KEY=your_key
VITE_DEFAULT_MODEL=gpt-4o

### Supported Models

OpenAI: gpt-4o, gpt-4o-mini, gpt-4-turbo, gpt-3.5-turbo
Anthropic: claude-3-5-sonnet-20241022, claude-3-opus-20240229, claude-3-sonnet-20240229
Google Gemini: gemini-1.5-pro, gemini-1.5-flash

## Troubleshooting

### API Key Errors
- Invalid API key: Verify your key is correct and not expired
- Rate limit exceeded: Wait a few minutes and try again
- Network error: Check your internet connection

### Generation Issues
- No response: AI might be experiencing high load, try again or switch providers
- Incomplete files: Provide more detail in your prompt
- Parsing errors: Try rephrasing your request

### Build Errors

npm install

If issues persist:
rm -rf node_modules package-lock.json
npm install

## Contributing

1. Fork the repository
2. Create a feature branch
3. Commit your changes
4. Push to the branch
5. Open a Pull Request

## License

MIT License

## Acknowledgments

- Inspired by bolt.new
- Built with React, Vite, and CodeMirror
- Powered by OpenAI, Anthropic, and Google Gemini