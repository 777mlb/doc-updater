import express from 'express';
import * as path from 'path';
import * as dotenv from 'dotenv';
import { DocWorkflowAgent } from './agents/doc_reader';

// Load environment variables
dotenv.config();

const app = express();
const port = 3000;

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

// Store suggestions in memory (in a real app, you'd use a database)
let latestSuggestions: any[] = [];

// Store active SSE connections for progress updates
let activeConnections: any[] = [];

// API endpoint to get suggestions
app.get('/api/suggestions', (req, res) => {
  res.json(latestSuggestions);
});

// Progress updates via Server-Sent Events
app.get('/api/progress', (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'Access-Control-Allow-Origin': '*'
  });

  // Add this connection to active connections
  activeConnections.push(res);

  // Remove connection when client disconnects
  req.on('close', () => {
    activeConnections = activeConnections.filter(conn => conn !== res);
  });
});

function broadcastProgress(message: string) {
  const data = `data: ${JSON.stringify({ message, timestamp: new Date().toISOString() })}\n\n`;
  activeConnections.forEach(res => {
    try {
      res.write(data);
    } catch (error) {
      // Remove dead connections
      activeConnections = activeConnections.filter(conn => conn !== res);
    }
  });
}

// API endpoint to trigger analysis
app.post('/api/analyze', async (req, res) => {
  try {
    // Check if we have an OpenAI API key
    const apiKey = process.env.OPENAI_API_KEY;
    
    if (!apiKey) {
      // Demo mode with mock suggestions
      broadcastProgress('🎭 Running in demo mode (no OpenAI API key)');
      broadcastProgress('📝 Generating sample suggestions...');
      const demoSuggestions = generateDemoSuggestions();
      latestSuggestions = demoSuggestions;
      broadcastProgress('✅ Demo suggestions ready!');
      
      res.json({ 
        success: true, 
        count: demoSuggestions.length,
        suggestions: demoSuggestions,
        demo: true
      });
      return;
    }
    
    broadcastProgress('🔧 Initializing AI documentation agent...');
    const agent = new DocWorkflowAgent();
    const webhookPath = path.join(__dirname, 'mock-webhook.json');
    
    broadcastProgress('📋 Loading webhook payload...');
    console.log('🚀 Starting analysis via web interface...');
    
    // Monkey patch console.log to broadcast progress
    const originalLog = console.log;
    console.log = (...args) => {
      const message = args.join(' ');
      if (message.includes('🔧') || message.includes('📋') || message.includes('✓') || 
          message.includes('🔄') || message.includes('👤') || message.includes('📁') || 
          message.includes('🔍') || message.includes('📊') || message.includes('🤖') ||
          message.includes('✅')) {
        broadcastProgress(message);
      }
      originalLog(...args);
    };
    
    try {
      const suggestions = await agent.processWebhookPayload(webhookPath);
      
      // Store suggestions for UI display
      latestSuggestions = suggestions;
      
      broadcastProgress(`✅ Analysis complete! Generated ${suggestions.length} suggestions`);
      
      res.json({ 
        success: true, 
        count: suggestions.length,
        suggestions: suggestions 
      });
    } finally {
      // Restore original console.log
      console.log = originalLog;
    }
  } catch (error) {
    console.error('Analysis error:', error);
    broadcastProgress('❌ Analysis failed: ' + (error instanceof Error ? error.message : String(error)));
    res.status(500).json({ 
      success: false, 
      error: error instanceof Error ? error.message : String(error) 
    });
  }
});

function generateDemoSuggestions() {
  return [
    {
      docFile: 'api/authentication.md',
      reason: 'User-facing changes from commit: Add user authentication middleware',
      suggestedChanges: [
        '## JWT Authentication\n\nThis API now uses JWT tokens for authentication. All protected endpoints require a valid JWT token in the Authorization header.\n\n### Usage\n\n```bash\ncurl -H "Authorization: Bearer <your-jwt-token>" \\\n  https://api.example.com/api/protected/users\n```\n\n### Getting a Token\n\nTo obtain a JWT token, make a POST request to `/auth/login` with your credentials:\n\n```bash\ncurl -X POST https://api.example.com/auth/login \\\n  -H "Content-Type: application/json" \\\n  -d \'{"email": "user@example.com", "password": "your-password"}\'\n```\n\n### Environment Variables\n\nEnsure `JWT_SECRET` is set in your environment variables for token signing.'
      ],
      priority: 'high' as const
    },
    {
      docFile: 'integrations/linear.md',
      reason: 'User-facing changes from commit: Add Linear integration for enhanced context gathering before doc updates',
      suggestedChanges: [
        '# Linear Integration\n\nConnect your Linear workspace to automatically gather context for documentation updates.\n\n## Setup\n\n1. Get your Linear API key from [Linear Settings > API](https://linear.app/settings/api)\n2. Add the API key to your environment:\n\n```bash\nLINEAR_API_KEY=your_linear_api_key_here\n```\n\n## Features\n\n- **Automatic Issue Linking**: Commits referencing Linear issues (e.g., `DOC-123`) automatically gather issue context\n- **Smart Search**: When no issue is referenced, the system searches for related Linear issues\n- **Context Enrichment**: Business requirements and user impact are extracted from Linear issues\n\n## Issue Reference Format\n\nReference Linear issues in your commit messages using the format: `TEAM-NUMBER`\n\nExample: `Add authentication - fixes DOC-123`'
      ],
      priority: 'medium' as const
    },
    {
      docFile: 'setup/environment.md',
      reason: 'User-facing changes from commit: Add Linear integration for enhanced context gathering before doc updates',
      suggestedChanges: [
        '## Environment Variables\n\nAdd these new environment variables to your `.env` file:\n\n```bash\n# Linear Integration (Optional)\nLINEAR_API_KEY=your_linear_api_key_here\n\n# OpenAI Integration (Required)\nOPENAI_API_KEY=your_openai_api_key_here\n\n# JWT Authentication (Required)\nJWT_SECRET=your-super-secret-jwt-key\n```\n\n### Getting API Keys\n\n- **Linear API Key**: Available in [Linear Settings > API](https://linear.app/settings/api)\n- **OpenAI API Key**: Get from [OpenAI Platform](https://platform.openai.com/api-keys)\n- **JWT Secret**: Generate a secure random string (32+ characters recommended)'
      ],
      priority: 'high' as const
    }
  ];
}

// Serve the React app
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(port, () => {
  console.log(`🌐 Server running at http://localhost:${port}`);
});