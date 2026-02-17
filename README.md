# OpenClaw Graphiti Memory Plugin

A temporal knowledge graph memory plugin for [OpenClaw](https://openclaw.ai) that gives your AI agents persistent, searchable memory across conversations.

## What This Plugin Does

This plugin integrates Graphiti (a temporal knowledge graph) with OpenClaw to provide:

- **Persistent Memory**: Facts and conversations are stored in a Neo4j graph database
- **Temporal Context**: Knowledge is stored with timestamps and relationships over time  
- **Auto-Recall**: Relevant facts are automatically injected before each AI response
- **Auto-Capture**: Important facts are automatically extracted from conversations
- **Manual Tools**: `graphiti_search` and `graphiti_store` for explicit memory operations
- **Cross-Session Memory**: Knowledge persists across OpenClaw restarts and conversations

### Key Differentiator: Google Models via OpenRouter

Unlike other Graphiti setups that use OpenAI, this plugin is configured to use **Google's latest models via OpenRouter**:
- **LLM**: `google/gemini-2.0-flash-001` for entity extraction and reasoning
- **Embeddings**: `google/gemini-embedding-001` for semantic search
- **Cost-effective**: Google models are significantly cheaper than OpenAI equivalents
- **Performance**: Gemini 2.0 Flash matches or exceeds GPT-4 on many tasks

## Architecture

```
┌─────────────────────────────────────────────────────┐
│                 OpenClaw Agent                       │
│                                                      │
│  ┌───────────────────┐    ┌─────────────────────┐   │
│  │   Auto-Recall     │◄───┤  Auto-Capture       │   │
│  │ (before AI turn)  │    │ (after AI turn)     │   │
│  └───────────────────┘    └─────────────────────┘   │
│            │                        │               │
│            ▼                        ▼               │
│  ┌─────────────────────────────────────────────┐   │
│  │         Graphiti Memory Plugin               │   │
│  │                                             │   │
│  │  • graphiti_search (manual queries)        │   │
│  │  • graphiti_store (manual facts)           │   │
│  └─────────────────────────────────────────────┘   │
│                        │                           │
└────────────────────────┼───────────────────────────┘
                         │ HTTP API
                         ▼
┌─────────────────────────────────────────────────────┐
│                  Graphiti Container                  │
│                                                      │
│  ┌─────────────────┐    ┌─────────────────────────┐ │
│  │  Gemini 2.0     │    │   Gemini Embeddings    │ │
│  │  Flash (LLM)    │    │   (Semantic Search)    │ │
│  └─────────────────┘    └─────────────────────────┘ │
│                    │                               │
│                    ▼                               │
│              ┌──────────┐                         │
│              │  Neo4j   │                         │
│              │ Database │                         │
│              └──────────┘                         │
└─────────────────────────────────────────────────────┘
```

## Prerequisites

- [OpenClaw](https://openclaw.ai) installed and configured
- Docker and Docker Compose
- [OpenRouter](https://openrouter.ai) API key (for Google models)
- 4GB+ available RAM (for Neo4j)

## Setup

### 1. Set Up Neo4j Database

First, create a Neo4j container for the graph database:

```bash
docker run -d \
  --name neo4j-kg \
  -p 7474:7474 -p 7687:7687 \
  -e NEO4J_AUTH=neo4j/your-secure-password \
  -e NEO4J_PLUGINS='["apoc"]' \
  -v neo4j_data:/data \
  -v neo4j_logs:/logs \
  --restart unless-stopped \
  neo4j:5.26.0
```

### 2. Set Up Graphiti Container

Create the Graphiti container with Google models via OpenRouter:

```bash
docker run -d --name graphiti \
  -p 8001:8000 \
  -e OPENAI_API_KEY="your-openrouter-api-key" \
  -e OPENAI_BASE_URL="https://openrouter.ai/api/v1" \
  -e MODEL_NAME="google/gemini-2.0-flash-001" \
  -e EMBEDDING_MODEL_NAME="google/gemini-embedding-001" \
  -e NEO4J_URI="bolt://host.docker.internal:7687" \
  -e NEO4J_USER=neo4j \
  -e NEO4J_PASSWORD=your-secure-password \
  --restart unless-stopped \
  zepai/graphiti:latest
```

**Important Notes:**
- Replace `your-openrouter-api-key` with your actual OpenRouter API key
- Replace `your-secure-password` with the same password you used for Neo4j
- The plugin uses `host.docker.internal` to connect to Neo4j from the container

### 3. Install the Plugin

Clone and install the plugin:

```bash
# Clone the plugin
git clone https://github.com/feistyagency/openclaw-graphiti-memory.git
cd openclaw-graphiti-memory

# Enable the plugin in OpenClaw
openclaw plugins enable .

# Or copy to plugins directory
cp -r . ~/.openclaw/plugins/openclaw-graphiti/
openclaw plugins enable openclaw-graphiti
```

### 4. Configure the Plugin

The plugin will be available in OpenClaw's plugin settings. Configure these options:

| Option | Default | Description |
|--------|---------|-------------|
| **graphitiUrl** | `http://localhost:8001` | URL of your Graphiti container |
| **groupId** | `clawdbot-main` | Namespace for storing facts |
| **autoRecall** | `true` | Auto-inject relevant facts before AI responses |
| **autoCapture** | `true` | Auto-extract facts from conversations |
| **maxRecallResults** | `5` | Max facts to inject per turn |
| **debug** | `false` | Enable verbose logging |

## How It Works

### Auto-Recall

Before each AI response, the plugin:
1. Takes the user's input/prompt
2. Searches the knowledge graph for relevant facts
3. Injects a `<graphiti-context>` block with temporal facts
4. The AI uses this context naturally in its response

Example injected context:
```
<graphiti-context>
Relevant temporal facts from knowledge graph (reference when relevant):

- User prefers email updates on Fridays (2026-02-15)
- Current project: NeedleFree app deployment (2026-02-17)  
- Neo4j database password was changed last week (2026-02-10)

Use naturally when relevant. Don't force into every response.
</graphiti-context>
```

### Auto-Capture  

After each conversation turn, the plugin:
1. Extracts the latest user + assistant message exchange
2. Sends it to Graphiti for fact extraction and storage
3. Graphiti uses Gemini 2.0 Flash to identify entities, relationships, and temporal facts
4. Facts are stored in the Neo4j graph with timestamps

### Manual Tools

The plugin provides two tools for explicit memory operations:

#### `graphiti_search`
Search the knowledge graph manually:
```typescript
// Example usage in OpenClaw
const results = await tools.graphiti_search({
  query: "What did we decide about the deployment schedule?",
  maxResults: 10
})
```

#### `graphiti_store`  
Store important facts manually:
```typescript
// Example usage in OpenClaw
await tools.graphiti_store({
  fact: "User prefers deployment notifications on Slack",
  speaker: "Will"
})
```

## Docker Compose Setup (Alternative)

For easier management, you can use Docker Compose to run both Neo4j and Graphiti together:

```yaml
version: '3.8'

services:
  graphiti:
    image: zepai/graphiti:latest
    container_name: graphiti
    ports:
      - "8001:8000"
    environment:
      - OPENAI_API_KEY=your-openrouter-api-key
      - OPENAI_BASE_URL=https://openrouter.ai/api/v1
      - MODEL_NAME=google/gemini-2.0-flash-001  
      - EMBEDDING_MODEL_NAME=google/gemini-embedding-001
      - NEO4J_URI=bolt://neo4j:7687
      - NEO4J_USER=neo4j
      - NEO4J_PASSWORD=your-secure-password
    depends_on:
      neo4j:
        condition: service_healthy
    restart: unless-stopped

  neo4j:
    image: neo4j:5.26.0
    container_name: neo4j-kg
    ports:
      - "7474:7474"
      - "7687:7687"
    environment:
      - NEO4J_AUTH=neo4j/your-secure-password
      - NEO4J_PLUGINS=["apoc"]
    volumes:
      - neo4j_data:/data
      - neo4j_logs:/logs
    healthcheck:
      test: ["CMD-SHELL", "wget -q --spider http://localhost:7474 || exit 1"]
      interval: 10s
      timeout: 5s
      retries: 5
    restart: unless-stopped

volumes:
  neo4j_data:
  neo4j_logs:
```

Save this as `docker-compose.yml` and run:
```bash
docker compose up -d
```

## Configuration Options

### Plugin Settings

Configure these in OpenClaw's plugin settings or via environment variables:

| Setting | Type | Default | Description |
|---------|------|---------|-------------|
| `graphitiUrl` | string | `http://localhost:8001` | Graphiti API endpoint |
| `groupId` | string | `clawdbot-main` | Knowledge graph group/namespace |
| `autoRecall` | boolean | `true` | Enable automatic fact recall |
| `autoCapture` | boolean | `true` | Enable automatic fact extraction |
| `maxRecallResults` | number | `5` | Maximum facts to inject per turn |
| `debug` | boolean | `false` | Enable debug logging |

### Graphiti Container Environment

| Variable | Required | Description |
|----------|----------|-------------|
| `OPENAI_API_KEY` | ✅ | Your OpenRouter API key |
| `OPENAI_BASE_URL` | ✅ | `https://openrouter.ai/api/v1` |
| `MODEL_NAME` | ✅ | `google/gemini-2.0-flash-001` |
| `EMBEDDING_MODEL_NAME` | ✅ | `google/gemini-embedding-001` |
| `NEO4J_URI` | ✅ | `bolt://host.docker.internal:7687` |
| `NEO4J_USER` | ✅ | `neo4j` |
| `NEO4J_PASSWORD` | ✅ | Your Neo4j password |

## Troubleshooting

### Plugin Not Loading
```bash
# Check OpenClaw plugins
openclaw plugins list

# Check logs  
openclaw logs --follow

# Ensure TypeScript files are compiled
cd ~/.openclaw/plugins/openclaw-graphiti/
npm install
```

### Graphiti Connection Issues
```bash
# Check Graphiti health
curl http://localhost:8001/healthcheck

# Check Graphiti logs
docker logs graphiti

# Verify Neo4j is running
docker logs neo4j-kg
curl http://localhost:7474
```

### Neo4j Connection Issues
```bash
# Test Neo4j connectivity
docker exec -it neo4j-kg cypher-shell -u neo4j -p your-password

# Check if APOC is loaded
docker exec -it neo4j-kg cypher-shell -u neo4j -p your-password \
  -c "CALL dbms.procedures() YIELD name WHERE name STARTS WITH 'apoc' RETURN count(name);"
```

### Memory Not Working
1. **Check auto-recall**: Enable debug logging and verify facts are being injected
2. **Check auto-capture**: Look for Graphiti logs showing message ingestion  
3. **Verify group ID**: Ensure the `groupId` setting matches your intended namespace
4. **Test manually**: Use `graphiti_search` tool to verify facts are stored

### OpenRouter/Google Model Issues
```bash
# Test OpenRouter API directly
curl -X POST https://openrouter.ai/api/v1/chat/completions \
  -H "Authorization: Bearer your-api-key" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "google/gemini-2.0-flash-001",
    "messages": [{"role": "user", "content": "Hello"}]
  }'

# Check Graphiti model configuration
docker exec graphiti env | grep MODEL
```

### Performance Issues
- **Neo4j memory**: Increase Docker memory limit (4GB+ recommended)
- **Too many facts**: Reduce `maxRecallResults` to 3-5
- **Slow searches**: Check Neo4j indexes: `CREATE INDEX ON :Entity(name)`

## Cost Estimates

Using Google models via OpenRouter:

| Model | Type | Cost (per 1M tokens) | Usage |
|-------|------|---------------------|--------|
| Gemini 2.0 Flash | LLM | ~$0.075 input, ~$0.30 output | Fact extraction |
| Gemini Embeddings | Embeddings | Free (rate limited) | Semantic search |

**Typical monthly cost**: < $5 for moderate usage (100-200 conversations)

Compare to OpenAI:
- GPT-4: $2.50 input, $10.00 output per 1M tokens  
- text-embedding-3-small: $0.02 per 1M tokens

Google models provide 90%+ of the quality at ~20% of the cost.

## License

MIT License - see [LICENSE](LICENSE) for details.

## Contributing

1. Fork the repository
2. Create a feature branch: `git checkout -b feature-name`
3. Make your changes and test thoroughly
4. Submit a pull request with a clear description

## Support

- [OpenClaw Discord](https://discord.gg/openclaw)
- [Graphiti Documentation](https://docs.graphiti.ai)
- [Neo4j Documentation](https://neo4j.com/docs/)
- [OpenRouter Documentation](https://openrouter.ai/docs)

For issues with this plugin, please open a GitHub issue with:
- OpenClaw version
- Plugin configuration  
- Docker logs from Graphiti and Neo4j containers
- Steps to reproduce the problem