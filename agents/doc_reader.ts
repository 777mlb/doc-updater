import { Agent, run, tool } from '@openai/agents';
import * as fs from 'fs';
import * as path from 'path';
import { z } from 'zod';
import * as dotenv from 'dotenv';

dotenv.config({ path: path.join(__dirname, '../../.env') });

const DocsPath = '../../mintlify-docs/docs';

interface DocFile {
  path: string;
  content: string;
  type: 'mdx' | 'md' | 'json';
}

interface WebhookPayload {
  event_type: string;
  repository: {
    name: string;
    full_name: string;
  };
  commits: Array<{
    id: string;
    message: string;
    author: {
      name: string;
      email: string;
    };
    added: string[];
    removed: string[];
    modified: string[];
  }>;
  code_changes: Record<string, {
    status: 'added' | 'modified' | 'removed';
    content?: string;
    diff?: string;
  }>;
}

interface DocUpdateSuggestion {
  docFile: string;
  reason: string;
  suggestedChanges: string[];
  priority: 'high' | 'medium' | 'low';
}

class DocWorkflowAgent {
  private agent: Agent;
  private docsDirectory: string;

  constructor() {
    console.log('🔧 Initializing DocWorkflowAgent...');
    this.docsDirectory = path.resolve(__dirname, DocsPath);
    
    // We'll create the agent with tools later in each analysis call
    this.agent = null as any;
  }

  private createAnalysisAgent(relevantChanges: Record<string, any>) {
    const readDocFileTool = tool({
      name: 'read_doc_file',
      description: 'Read a specific documentation file',
      parameters: z.object({
        filePath: z.string().describe('Path to the documentation file relative to docs directory')
      }),
      execute: async (input) => {
        try {
          return await this.readDocFile(input.filePath);
        } catch (error) {
          return `Error reading file: ${error instanceof Error ? error.message : String(error)}`;
        }
      }
    });

    const listDocFilesTool = tool({
      name: 'list_doc_files',
      description: 'List all documentation files in a directory',
      parameters: z.object({
        directory: z.string().default('').describe('Directory path relative to docs root (defaults to root)')
      }),
      execute: async (input) => {
        try {
          return await this.listDocFiles(input.directory);
        } catch (error) {
          return [];
        }
      }
    });

    const analyzeCodeChangesTool = tool({
      name: 'analyze_code_changes', 
      description: 'Analyze code changes and suggest documentation updates',
      parameters: z.object({
        commitMessage: z.string().describe('Commit message describing the changes')
      }),
      execute: async (input) => {
        return this.analyzeCodeChanges(relevantChanges, input.commitMessage);
      }
    });
    
    return new Agent({
      name: 'Documentation Update Agent',
      instructions: `You are a documentation update specialist. Your job is to provide SPECIFIC documentation updates based on USER-FACING code changes by analyzing existing documentation files.

CRITICAL PROCESS:
1. Use analyze_code_changes to understand the code changes
2. Use list_doc_files to see what documentation exists
3. Use read_doc_file to read relevant existing documentation
4. Provide specific updates that modify existing content or suggest new sections

ONLY suggest documentation updates for USER-FACING changes:
✅ New APIs, authentication, environment variables
✅ New features, integrations, dependencies  
✅ Setup/configuration changes
✅ Breaking changes requiring user action

SKIP internal changes:
❌ Code refactoring, performance optimizations, bug fixes

For user-facing changes, provide SPECIFIC documentation updates with:
- Which existing file to update (based on files you read)
- Exact text to add/modify
- Clear reasoning for the change`,
      tools: [readDocFileTool, listDocFilesTool, analyzeCodeChangesTool]
    });
  }

  private async readDocFile(filePath: string): Promise<string> {
    console.log(`📖 Reading file: ${filePath}`);
    try {
      // Validate that we're only reading documentation files
      const ext = path.extname(filePath).toLowerCase();
      if (!['.md', '.mdx', '.json'].includes(ext)) {
        console.log(`⚠️ Skipping non-documentation file: ${filePath}`);
        return `Error: ${filePath} is not a documentation file. Only .md, .mdx, and .json files are supported.`;
      }

      const fullPath = path.join(this.docsDirectory, filePath);
      
      if (!fs.existsSync(fullPath)) {
        console.log(`❌ Documentation file not found: ${filePath}`);
        return `Error: Documentation file not found: ${filePath}. Available files can be found using list_doc_files.`;
      }

      const content = fs.readFileSync(fullPath, 'utf-8');
      console.log(`✓ Successfully read ${filePath} (${content.length} characters)`);
      return content;
    } catch (error) {
      console.log(`❌ Failed to read ${filePath}: ${error instanceof Error ? error.message : String(error)}`);
      return `Error reading file ${filePath}: ${error instanceof Error ? error.message : String(error)}`;
    }
  }

  private async listDocFiles(directory: string): Promise<DocFile[]> {
    console.log(`📁 Scanning directory: ${directory || 'root'}`);
    try {
      // Handle "root" directory specifically
      const cleanDirectory = directory === 'root' ? '' : directory;
      const targetDir = path.join(this.docsDirectory, cleanDirectory);
      
      if (!fs.existsSync(targetDir)) {
        throw new Error(`Directory not found: ${directory || 'root'}`);
      }

      const files: DocFile[] = [];
      
      const scanDirectory = (dir: string, basePath: string = '') => {
        const items = fs.readdirSync(dir);
        
        for (const item of items) {
          const itemPath = path.join(dir, item);
          const relativePath = path.join(basePath, item);
          const stat = fs.statSync(itemPath);
          
          if (stat.isDirectory()) {
            scanDirectory(itemPath, relativePath);
          } else if (stat.isFile()) {
            const ext = path.extname(item).toLowerCase();
            if (['.md', '.mdx', '.json'].includes(ext)) {
              const content = fs.readFileSync(itemPath, 'utf-8');
              files.push({
                path: relativePath,
                content: content.substring(0, 1000), // Preview only
                type: ext.slice(1) as 'md' | 'mdx' | 'json'
              });
            }
          }
        }
      };

      scanDirectory(targetDir);
      console.log(`✓ Found ${files.length} documentation files`);
      return files;
    } catch (error) {
      console.log(`❌ Failed to scan directory: ${directory || 'root'}`);
      throw new Error(`Failed to list files in ${directory}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async analyzeCodeChanges(codeChanges: Record<string, any>, commitMessage: string): Promise<string> {
    console.log(`🔍 Analyzing code changes from commit: "${commitMessage}"`);
    
    let analysis = `## Code Change Analysis\n\n**Commit**: ${commitMessage}\n\n**Files Changed**:\n`;
    
    for (const [filePath, change] of Object.entries(codeChanges)) {
      analysis += `- ${filePath} (${change.status})\n`;
      
      if (change.content) {
        console.log(`📄 Analyzing new file: ${filePath}`);
        analysis += `  - New file with ${change.content.length} characters\n`;
      }
      
      if (change.diff) {
        console.log(`📝 Analyzing modifications to: ${filePath}`);
        analysis += `  - Modified file with changes\n`;
      }
    }
    
    analysis += `\n**Analysis Complete**: Found ${Object.keys(codeChanges).length} file changes`;
    console.log(`✓ Code change analysis completed`);
    return analysis;
  }

  /**
   * Main workflow: Process webhook payload and suggest documentation updates
   */
  async processWebhookPayload(webhookPath: string): Promise<DocUpdateSuggestion[]> {
    console.log('🚀 Starting documentation update workflow...');
    console.log(`📋 Loading webhook payload from: ${webhookPath}`);
    
    // Load the mock webhook payload
    const webhook = this.loadWebhookPayload(webhookPath);
    console.log(`✓ Loaded webhook for repository: ${webhook.repository.full_name}`);
    console.log(`✓ Found ${webhook.commits.length} commits to analyze`);
    
    // Process commits in parallel for faster analysis
    console.log(`\n🚀 Processing all ${webhook.commits.length} commits in parallel...`);
    
    const commitPromises = webhook.commits.map(async (commit) => {
      console.log(`\n🔄 Starting commit: ${commit.id.substring(0, 8)} - "${commit.message}"`);
      console.log(`👤 Author: ${commit.author.name} <${commit.author.email}>`);
      console.log(`📁 Files affected: ${commit.added.length + commit.modified.length + commit.removed.length}`);
      
      return await this.analyzeCommitForDocUpdates(commit, webhook.code_changes);
    });
    
    const allSuggestions = await Promise.all(commitPromises);
    const suggestions = allSuggestions.flat();
    
    console.log(`\n✅ Workflow complete! Generated ${suggestions.length} documentation update suggestions`);
    return suggestions;
  }

  /**
   * Analyze a specific commit and its code changes to suggest doc updates
   */
  private async analyzeCommitForDocUpdates(commit: any, codeChanges: Record<string, any>): Promise<DocUpdateSuggestion[]> {
    console.log(`🔍 Analyzing commit changes for documentation impact...`);
    
    // Filter code changes relevant to this commit
    const relevantChanges: Record<string, any> = {};
    for (const file of [...commit.added, ...commit.modified]) {
      if (codeChanges[file]) {
        relevantChanges[file] = codeChanges[file];
      }
    }
    
    console.log(`📊 Found ${Object.keys(relevantChanges).length} relevant code changes`);
    
    // Detailed AI prompt that guides through documentation analysis
    const message = `TASK: Analyze this commit and provide SPECIFIC documentation updates based on existing documentation.

STEP 1: Use analyze_code_changes tool with the code changes and commit message provided.

STEP 2: Determine if changes are USER-FACING or INTERNAL:
- USER-FACING: New APIs, authentication, env vars, integrations, setup changes
- INTERNAL: Code refactoring, performance optimizations, bug fixes

If INTERNAL ONLY, respond: "No documentation updates needed - changes are internal only"

STEP 3: If USER-FACING, use list_doc_files with directory="" or directory="root" to see existing documentation structure

STEP 4: Use read_doc_file to read ONLY existing documentation files from the docs directory (like .mdx, .md files from the list). 
DO NOT try to read code files like package.json, .env.example, or source files - these are the files being CHANGED, not documentation to read.

STEP 5: Provide SPECIFIC documentation updates in this format:

## Documentation Update Suggestions

### [EXISTING_DOC_FILE_PATH] - [SECTION]
**Current Content:** [Quote exact text from existing documentation file]
**Proposed Update:** [Provide complete updated text]
**Reasoning:** [Why this change is needed based on code changes]

Focus on updating EXISTING documentation files with specific changes. Only read .md/.mdx files from the documentation directory.`;

    console.log('🤖 AI agent analyzing code changes...');
    const agent = this.createAnalysisAgent(relevantChanges);
    const response = await run(agent, message);
    console.log('✓ AI analysis complete');
    
    // Parse the detailed AI response into suggestions
    const aiResponse = response.finalOutput || 'No detailed suggestions provided';
    
    // Check if AI determined no documentation updates are needed
    if (aiResponse.toLowerCase().includes('no documentation updates needed') || 
        aiResponse.toLowerCase().includes('changes are internal only')) {
      console.log('📋 No documentation updates needed - changes are internal only');
      return [];
    }
    
    // Create suggestions based on the AI response for user-facing changes
    const suggestions: DocUpdateSuggestion[] = [
      {
        docFile: 'Generated from AI Analysis',
        reason: `User-facing changes from commit: ${commit.message}`,
        suggestedChanges: [aiResponse],
        priority: 'high'
      }
    ];
    
    console.log(`📋 Generated detailed analysis for user-facing changes`);
    return suggestions;
  }

  /**
   * Load webhook payload from JSON file
   */
  private loadWebhookPayload(webhookPath: string): WebhookPayload {
    console.log(`📂 Reading webhook payload from: ${webhookPath}`);
    try {
      const content = fs.readFileSync(webhookPath, 'utf-8');
      const webhook = JSON.parse(content) as WebhookPayload;
      console.log(`✓ Successfully parsed webhook payload`);
      return webhook;
    } catch (error) {
      console.error(`❌ Failed to load webhook payload: ${error}`);
      throw new Error(`Failed to load webhook payload: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /**
   * Log documentation update suggestions to console
   */
  logSuggestions(suggestions: DocUpdateSuggestion[]): void {
    console.log('\n📝 DOCUMENTATION UPDATE SUGGESTIONS');
    console.log('=' .repeat(60));
    
    if (suggestions.length === 0) {
      console.log('No documentation updates suggested.');
      return;
    }
    
    suggestions.forEach((suggestion, index) => {
      console.log(`\n${index + 1}. ${suggestion.docFile} [${suggestion.priority.toUpperCase()} PRIORITY]`);
      console.log(`   Reason: ${suggestion.reason}`);
      console.log(`   Suggested Changes:`);
      suggestion.suggestedChanges.forEach((change, changeIndex) => {
        console.log(`     ${changeIndex + 1}. ${change}`);
      });
    });
    
    console.log('\n' + '='.repeat(60));
  }
}

export { DocWorkflowAgent };

// Example usage - New workflow
async function main() {
  console.log('🚀 Starting Documentation Workflow Agent...');
  
  const apiKey = process.env.OPENAI_API_KEY;
  
  if (!apiKey) {
    console.error('❌ OPENAI_API_KEY environment variable is required');
    process.exit(1);
  }

  console.log('✓ API key found, initializing agent...');
  const agent = new DocWorkflowAgent();
  console.log('✓ Agent initialized successfully!');

  try {
    console.log('\n🔥 Starting Documentation Update Workflow...');
    console.log('='.repeat(60));
    
    // Process the mock webhook payload
    const webhookPath = path.join(__dirname, '../../mock-webhook.json');
    console.log(`📂 Using mock webhook: ${webhookPath}`);
    
    const suggestions = await agent.processWebhookPayload(webhookPath);
    
    // Log all suggestions to console
    agent.logSuggestions(suggestions);
    
    console.log('\n🎉 Documentation workflow completed successfully!');
    console.log(`📋 Total suggestions generated: ${suggestions.length}`);

  } catch (error) {
    console.error('❌ Error:', error instanceof Error ? error.message : String(error));
  }
}

if (require.main === module) {
  main();
}