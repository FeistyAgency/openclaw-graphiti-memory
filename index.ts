import type { OpenClawPluginApi } from "openclaw/plugin-sdk"

interface GraphitiConfig {
	graphitiUrl: string
	groupId: string
	autoRecall: boolean
	autoCapture: boolean
	maxRecallResults: number
	debug: boolean
}

function parseConfig(raw: Record<string, unknown> | undefined): GraphitiConfig {
	const r = raw || {}
	return {
		graphitiUrl: (r.graphitiUrl as string) || "http://localhost:8001",
		groupId: (r.groupId as string) || "clawdbot-main",
		autoRecall: r.autoRecall !== false,
		autoCapture: r.autoCapture !== false,
		maxRecallResults: (r.maxRecallResults as number) || 5,
		debug: (r.debug as boolean) || false,
	}
}

async function graphitiSearch(
	url: string,
	query: string,
	groupId: string,
	maxFacts: number,
): Promise<{ fact: string; valid_at?: string }[]> {
	try {
		const resp = await fetch(`${url}/search`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				query,
				group_ids: [groupId],
				max_facts: maxFacts,
			}),
			signal: AbortSignal.timeout(5000),
		})
		if (!resp.ok) return []
		const data = (await resp.json()) as { facts?: { fact: string; valid_at?: string }[] }
		return data.facts || []
	} catch {
		return []
	}
}

async function graphitiIngest(
	url: string,
	groupId: string,
	roleType: string,
	role: string,
	content: string,
): Promise<boolean> {
	try {
		const resp = await fetch(`${url}/messages`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				group_id: groupId,
				messages: [
					{
						role_type: roleType,
						role,
						content: content.slice(0, 2000),
						timestamp: new Date().toISOString(),
					},
				],
			}),
			signal: AbortSignal.timeout(10000),
		})
		return resp.status === 200 || resp.status === 202
	} catch {
		return false
	}
}

function formatFacts(facts: { fact: string; valid_at?: string }[]): string | null {
	if (facts.length === 0) return null

	const lines = facts.map((f) => {
		const time = f.valid_at ? ` (${f.valid_at.split("T")[0]})` : ""
		return `- ${f.fact}${time}`
	})

	return [
		"<graphiti-context>",
		"Relevant temporal facts from knowledge graph (reference when relevant):",
		"",
		...lines,
		"",
		"Use naturally when relevant. Don't force into every response.",
		"</graphiti-context>",
	].join("\n")
}

export default {
	id: "openclaw-graphiti",
	name: "Graphiti Memory",
	description: "Local temporal knowledge graph memory via Graphiti + Neo4j",
	kind: "memory" as const,

	register(api: OpenClawPluginApi) {
		const cfg = parseConfig(api.pluginConfig)

		const log = cfg.debug
			? (msg: string) => api.logger.info(`graphiti: ${msg}`)
			: () => {}

		// Auto-recall: inject relevant facts before every AI turn
		if (cfg.autoRecall) {
			api.on(
				"before_agent_start",
				async (event: Record<string, unknown>) => {
					const prompt = event.prompt as string | undefined
					if (!prompt || prompt.length < 5) return

					log(`recalling for: ${prompt.slice(0, 60)}...`)

					const facts = await graphitiSearch(
						cfg.graphitiUrl,
						prompt,
						cfg.groupId,
						cfg.maxRecallResults,
					)

					const context = formatFacts(facts)
					if (!context) {
						log("no facts found")
						return
					}

					log(`injecting ${facts.length} facts`)
					return { prependContext: context }
				},
			)
		}

		// Auto-capture: extract facts from conversation after every turn
		if (cfg.autoCapture) {
			api.on("agent_end", async (event: Record<string, unknown>) => {
				if (!event.success || !Array.isArray(event.messages)) return

				// Get last user + assistant exchange
				const messages = event.messages as { role: string; content: unknown }[]
				const lastMessages: string[] = []

				for (let i = messages.length - 1; i >= 0 && lastMessages.length < 2; i--) {
					const msg = messages[i]
					if (msg.role !== "user" && msg.role !== "assistant") continue

					let text = ""
					if (typeof msg.content === "string") {
						text = msg.content
					} else if (Array.isArray(msg.content)) {
						text = (msg.content as { type?: string; text?: string }[])
							.filter((b) => b.type === "text")
							.map((b) => b.text || "")
							.join("\n")
					}

					// Skip noise
					if (
						text.length < 20 ||
						text.includes("HEARTBEAT") ||
						text.includes("NO_REPLY") ||
						text.includes("<graphiti-context>")
					)
						continue

					lastMessages.unshift(`[${msg.role}]: ${text.slice(0, 1000)}`)
				}

				if (lastMessages.length === 0) return

				const content = lastMessages.join("\n\n")
				log(`capturing ${content.length} chars`)

				await graphitiIngest(
					cfg.graphitiUrl,
					cfg.groupId,
					"user",
					"Conversation",
					content,
				)
			})
		}

		// Register search tool for manual queries
		api.registerTool({
			name: "graphiti_search",
			description:
				"Search the temporal knowledge graph for facts about people, events, decisions, and history. Use for questions about what happened, when, or who.",
			parameters: {
				type: "object" as const,
				properties: {
					query: {
						type: "string" as const,
						description: "Search query",
					},
					maxResults: {
						type: "number" as const,
						description: "Max results (default 10)",
					},
				},
				required: ["query"],
			},
			handler: async (params: { query: string; maxResults?: number }) => {
				const facts = await graphitiSearch(
					cfg.graphitiUrl,
					params.query,
					cfg.groupId,
					params.maxResults || 10,
				)
				if (facts.length === 0) return "No facts found."
				return facts
					.map((f) => `• ${f.fact} (${f.valid_at || "unknown date"})`)
					.join("\n")
			},
		})

		// Register store tool for manual fact logging
		api.registerTool({
			name: "graphiti_store",
			description:
				"Store an important fact in the temporal knowledge graph. Use for decisions, preferences, events worth remembering.",
			parameters: {
				type: "object" as const,
				properties: {
					fact: {
						type: "string" as const,
						description: "The fact to store",
					},
					speaker: {
						type: "string" as const,
						description: "Who said it (e.g. 'Will', 'GG')",
					},
				},
				required: ["fact"],
			},
			handler: async (params: { fact: string; speaker?: string }) => {
				const ok = await graphitiIngest(
					cfg.graphitiUrl,
					cfg.groupId,
					"user",
					params.speaker || "System",
					params.fact,
				)
				return ok ? "Stored." : "Failed to store."
			},
		})

		api.registerService({
			id: "openclaw-graphiti",
			start: async () => {
				// Health check
				try {
					const resp = await fetch(`${cfg.graphitiUrl}/healthcheck`, {
						signal: AbortSignal.timeout(3000),
					})
					if (resp.ok) {
						api.logger.info(
							`graphiti: connected to ${cfg.graphitiUrl} (group: ${cfg.groupId})`,
						)
					} else {
						api.logger.warn("graphiti: unhealthy")
					}
				} catch {
					api.logger.warn(
						`graphiti: cannot reach ${cfg.graphitiUrl}`,
					)
				}
			},
			stop: () => {
				api.logger.info("graphiti: stopped")
			},
		})
	},
}
