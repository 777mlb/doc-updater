import { Agent, run, tool } from '@openai/agents';
import * as fs from 'fs';
import * as path from 'path';
import { z } from 'zod';
import * as dotenv from 'dotenv';

dotenv.config({ path: path.join(__dirname, '../.env') });

const DocsPath = '../../mintlify-docs/docs';

interface DocFile {
  path: string;
  content: string;
  type: 'mdx' | 'md' | 'json';
}

class DocsSummarizerAgent {
  private agent: Agent;
  private docsDirectory: string;

  constructor() {
    this.docsDirectory = path.resolve(__dirname, DocsPath);
    
    const readDocFileTool = tool({
      name: 'read_doc_file',
      description: 'Read a specific documentation file',
      parameters: z.object({
        filePath: z.string().describe('Path to the documentation file relative to docs directory')
      }),
      execute: async (input) => {
        return this.readDocFile(input.filePath);
      }
    });

    const listDocFilesTool = tool({
      name: 'list_doc_files',
      description: 'List all documentation files in a directory',
      parameters: z.object({
        directory: z.string().default('').describe('Directory path relative to docs root (defaults to root)')
      }),
      execute: async (input) => {
        return this.listDocFiles(input.directory);
      }
    });

    const summarizeSectionTool = tool({
      name: 'summarize_section',
      description: 'Create a summary of a documentation section',
      parameters: z.object({
        content: z.string().describe('The content to summarize'),
        title: z.string().describe('Title of the section being summarized')
      }),
      execute: async (input) => {
        return this.createSectionSummary(input.content, input.title);
      }
    });
    
    this.agent = new Agent({
      name: 'Documentation Summarizer',
      instructions: `You are a documentation summarization specialist. Your job is to:
1. Read and analyze documentation files
2. Create comprehensive summaries that capture key information
3. Identify main topics, features, and important details
4. Provide structured summaries that are easy to understand

When summarizing docs:
- Focus on the most important information
- Maintain technical accuracy
- Use clear, concise language
- Organize information logically
- Highlight key features and capabilities

Available tools:
- read_doc_file: Read the contents of a specific documentation file
- list_doc_files: List all documentation files in a directory
- summarize_section: Create a formatted summary of content`,
      tools: [readDocFileTool, listDocFilesTool, summarizeSectionTool]
    });
  }

  private async readDocFile(filePath: string): Promise<string> {
    console.log(`📖 Reading file: ${filePath}`);
    try {
      const fullPath = path.join(this.docsDirectory, filePath);
      
      if (!fs.existsSync(fullPath)) {
        throw new Error(`File not found: ${filePath}`);
      }

      const content = fs.readFileSync(fullPath, 'utf-8');
      console.log(`✓ Successfully read ${filePath} (${content.length} characters)`);
      return content;
    } catch (error) {
      console.log(`❌ Failed to read ${filePath}`);
      throw new Error(`Failed to read file ${filePath}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async listDocFiles(directory: string): Promise<DocFile[]> {
    console.log(`📁 Scanning directory: ${directory || 'root'}`);
    try {
      const targetDir = path.join(this.docsDirectory, directory);
      
      if (!fs.existsSync(targetDir)) {
        throw new Error(`Directory not found: ${directory}`);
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

  private async createSectionSummary(content: string, title: string): Promise<string> {
    console.log(`📝 Creating summary for section: ${title}`);
    const lines = content.split('\n');
    const wordCount = content.split(/\s+/).length;
    
    const summary = `## ${title}
**Length**: ${lines.length} lines, ~${wordCount} words
**Summary**: ${content.substring(0, 200)}...

**Key Points**:
- Content type: ${this.detectContentType(content)}
- Structure: ${this.analyzeStructure(content)}`;
    
    console.log(`✓ Summary created for: ${title}`);
    return summary;
  }

  private detectContentType(content: string): string {
    if (content.includes('```')) return 'Contains code examples';
    if (content.includes('##')) return 'Structured documentation';
    if (content.includes('import ') || content.includes('export ')) return 'Technical reference';
    return 'General documentation';
  }

  private analyzeStructure(content: string): string {
    const headings = content.match(/^#+\s.+$/gm) || [];
    const codeBlocks = content.match(/```[\s\S]*?```/g) || [];
    
    return `${headings.length} headings, ${codeBlocks.length} code blocks`;
  }

  async summarizeAllDocs(): Promise<string> {
    console.log('🔍 Starting comprehensive documentation analysis...');
    console.log('📂 Scanning documentation directory structure...');
    
    const message = `Please provide a comprehensive summary of all documentation files. 
    Start by listing all available files, then read the key ones and create an organized summary 
    covering the main topics, features, and structure of the documentation.`;

    console.log('🤖 AI agent processing documentation...');
    const response = await run(this.agent, message);
    console.log('✅ Documentation analysis complete!');
    return response.finalOutput || 'No output received';
  }

  async summarizeSpecificFile(filePath: string): Promise<string> {
    console.log(`📄 Analyzing specific file: ${filePath}`);
    console.log('🔎 Reading file contents...');
    
    const message = `Please read and summarize the documentation file at: ${filePath}. 
    Provide a detailed summary including the main topics, key information, and any important technical details.`;

    console.log('🤖 AI agent processing file...');
    const response = await run(this.agent, message);
    console.log(`✅ File analysis complete for: ${filePath}`);
    return response.finalOutput || 'No output received';
  }

  async summarizeByTopic(topic: string): Promise<string> {
    console.log(`🎯 Searching for topic: "${topic}"`);
    console.log('🔍 Scanning all files for relevant content...');
    
    const message = `Please find and summarize all documentation related to: "${topic}". 
    Search through the available files and provide a comprehensive summary of information related to this topic.`;

    console.log('🤖 AI agent processing topic search...');
    const response = await run(this.agent, message);
    console.log(`✅ Topic analysis complete for: "${topic}"`);
    return response.finalOutput || 'No output received';
  }
}

export { DocsSummarizerAgent };

// Example usage
async function main() {
  console.log('🚀 Starting Documentation Summarization Agent...');
  
  const apiKey = process.env.OPENAI_API_KEY;
  
  if (!apiKey) {
    console.error('❌ OPENAI_API_KEY environment variable is required');
    process.exit(1);
  }

  console.log('✓ API key found, initializing agent...');
  const agent = new DocsSummarizerAgent();
  console.log('✓ Agent initialized successfully!');

  try {
    console.log('\n🔥 Starting Analysis Process...');
    console.log('='.repeat(50));
    
    console.log('\n📊 PHASE 1: Complete Documentation Summary');
    console.log('-'.repeat(50));
    const fullSummary = await agent.summarizeAllDocs();
    console.log(fullSummary);

    console.log('\n📊 PHASE 2: API Reference Summary');
    console.log('-'.repeat(50));
    const apiSummary = await agent.summarizeByTopic('API');
    console.log(apiSummary);

    console.log('\n📊 PHASE 3: Quickstart Guide Summary');
    console.log('-'.repeat(50));
    const quickstartSummary = await agent.summarizeSpecificFile('quickstart.mdx');
    console.log(quickstartSummary);
    
    console.log('\n🎉 All analysis phases completed successfully!');

  } catch (error) {
    console.error('❌ Error:', error instanceof Error ? error.message : String(error));
  }
}

if (require.main === module) {
  main();
}