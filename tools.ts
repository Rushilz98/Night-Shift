import { jsonObjectSchema, tool, type JsonObject } from "@future-agi/omega-core";
import { createProjectHypoTools, projectHypoTools } from "./src/studio/tools.js";

export { createProjectHypoTools, projectHypoTools };

const scaffoldToolInput = jsonObjectSchema({}, {
  additionalProperties: true,
  description: "Scaffolded tool input. Replace with a stricter schema before production."
});

export const scaffoldTools = [
  tool({
    name: "web_search",
    description: "Search the web or configured search index for evidence.",
    inputSchema: scaffoldToolInput,
    annotations: {
      title: "Web Search",
      readOnly: true,
      destructive: false,
      idempotent: true,
      risk: "low",
      approval: {
        mode: "never",
        reason: "Generated read-only scaffold tool."
      },
      evidence: {
        required: true,
        kinds: ["argument_keys", "content_preview"],
        maxPreviewChars: 1200
      },
      provenance: {
        kind: "local",
        source: "omega init"
      }
    },
    async execute(input, context) {
      await context.learn({
        kind: "tool_success",
        content: "web_search scaffold tool returned placeholder evidence. Replace it with a real implementation before production.",
        confidence: 0.7,
        source: "web_search",
        tags: ["omega-init", "tool-stub", "web_search"]
      });
      return scaffoldToolResult("web_search", input, "stubbed");
    }
  }),
  tool({
    name: "read_url",
    description: "Read an approved URL and summarize relevant evidence.",
    inputSchema: scaffoldToolInput,
    annotations: {
      title: "Read Url",
      readOnly: true,
      destructive: false,
      idempotent: true,
      risk: "low",
      approval: {
        mode: "never",
        reason: "Generated read-only scaffold tool."
      },
      evidence: {
        required: true,
        kinds: ["argument_keys", "content_preview"],
        maxPreviewChars: 1200
      },
      provenance: {
        kind: "local",
        source: "omega init"
      }
    },
    async execute(input, context) {
      await context.learn({
        kind: "tool_success",
        content: "read_url scaffold tool returned placeholder evidence. Replace it with a real implementation before production.",
        confidence: 0.7,
        source: "read_url",
        tags: ["omega-init", "tool-stub", "read_url"]
      });
      return scaffoldToolResult("read_url", input, "stubbed");
    }
  }),
  tool({
    name: "extract_pdf",
    description: "Extract text and evidence anchors from approved PDF files.",
    inputSchema: scaffoldToolInput,
    annotations: {
      title: "Extract Pdf",
      readOnly: true,
      destructive: false,
      idempotent: true,
      risk: "low",
      approval: {
        mode: "never",
        reason: "Generated read-only scaffold tool."
      },
      evidence: {
        required: true,
        kinds: ["argument_keys", "content_preview"],
        maxPreviewChars: 1200
      },
      provenance: {
        kind: "local",
        source: "omega init"
      }
    },
    async execute(input, context) {
      await context.learn({
        kind: "tool_success",
        content: "extract_pdf scaffold tool returned placeholder evidence. Replace it with a real implementation before production.",
        confidence: 0.7,
        source: "extract_pdf",
        tags: ["omega-init", "tool-stub", "extract_pdf"]
      });
      return scaffoldToolResult("extract_pdf", input, "stubbed");
    }
  }),
  tool({
    name: "quote_sources",
    description: "Return source quotes and citation metadata for evidence review.",
    inputSchema: scaffoldToolInput,
    annotations: {
      title: "Quote Sources",
      readOnly: true,
      destructive: false,
      idempotent: true,
      risk: "low",
      approval: {
        mode: "never",
        reason: "Generated read-only scaffold tool."
      },
      evidence: {
        required: true,
        kinds: ["argument_keys", "content_preview"],
        maxPreviewChars: 1200
      },
      provenance: {
        kind: "local",
        source: "omega init"
      }
    },
    async execute(input, context) {
      await context.learn({
        kind: "tool_success",
        content: "quote_sources scaffold tool returned placeholder evidence. Replace it with a real implementation before production.",
        confidence: 0.7,
        source: "quote_sources",
        tags: ["omega-init", "tool-stub", "quote_sources"]
      });
      return scaffoldToolResult("quote_sources", input, "stubbed");
    }
  })
];

function scaffoldToolResult(name: string, input: JsonObject, status: string): JsonObject {
  return {
    tool: name,
    status,
    input,
    evidence: {
      source: "omega-init-scaffold",
      checkedAt: new Date().toISOString(),
      replaceBeforeProduction: true
    },
    next: "Replace this generated stub with a real connector or local tool implementation, then run eval and framework checks."
  };
}
