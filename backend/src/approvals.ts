// Approval policy (Phase 2, item 1; hardened per pre-Phase-3 review).
//
// There is NO blanket auto-approve. Exactly three categories are approved
// automatically:
//   1. web search            (tool name "web_search")
//   2. Microsoft Learn MCP   (explicit list of observed tool names, below)
//   3. file READS (read/glob/...) whose RESOLVED paths are inside kb/ or
//      agents/ (read-only areas), and file WRITES whose RESOLVED path is
//      inside kb/ only (never agents/)
//
// Everything else (shell tools included, even when they touch kb/) returns
// "approval": the adapter emits an approval_request event and waits for the
// user's decision from the UI.
//
// Path hardening: every path argument is resolved against the workspace
// root, normalized ("../" and "." collapse) and passed through the OS
// realpath resolver, so junctions/symlinks cannot smuggle a call outside
// kb/ (or a path that looks inside kb/ but is not).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export type ToolDecision = "auto" | "approval";

export interface ToolLike {
  id?: string;
  name?: string;
  args?: Record<string, unknown>;
  target?: string;
  preview?: string;
}

export interface PolicyOptions {
  /** Workspace root that kb/ and agents/ live in. Default below. */
  workspaceRoot?: string;
}

// The Strata workspace (agents/ + kb/) lives here unless overridden.
// Safe default: the sanitized workspace-template/ shipped with this repo
// (no customer data, no kb notes). Point STRATA_WORKSPACE_ROOT at your own
// agent workspace to use a real kb/ and agents/.
export const DEFAULT_WORKSPACE_ROOT = fileURLToPath(
  new URL("../../workspace-template", import.meta.url),
);

const SHELL_TOOLS =
  /^(pwsh|powershell|pwsh7|cmd|bash|sh|zsh|fish|terminal|exec|run_command|run_shell|shell)$/i;

const WEB_SEARCH_TOOLS = /^(web_search|websearch|search_web)$/i;

const FILE_READ_TOOLS = /^(read|read_file|glob|grep|search_files|list_dir|list_directory)$/i;

const FILE_WRITE_TOOLS = /^(write|write_file|edit|create_file|apply_patch|str_replace)$/i;

// Microsoft Learn MCP tools, EXPLICITLY listed. These are the exact names
// observed in Strata's session logs (the MCP server "custom-learn-microsoft-
// mcp" at https://learn.microsoft.com/api/mcp exposes three tools; Strata
// surfaces them both with and without the server prefix):
//   mcp__custom-learn-microsoft-mcp__microsoft_docs_search      (759 uses)
//   mcp__custom-learn-microsoft-mcp__microsoft_docs_fetch       (457 uses)
//   mcp__custom-learn-microsoft-mcp__microsoft_code_sample_search (367 uses)
//   microsoft_docs_search / microsoft_docs_fetch /
//   microsoft_code_sample_search                                  (bare forms)
// Any other tool name containing "microsoft" is NOT auto-approved.
const MS_LEARN_TOOLS = new Set([
  "mcp__custom-learn-microsoft-mcp__microsoft_docs_search",
  "mcp__custom-learn-microsoft-mcp__microsoft_docs_fetch",
  "mcp__custom-learn-microsoft-mcp__microsoft_code_sample_search",
  "microsoft_docs_search",
  "microsoft_docs_fetch",
  "microsoft_code_sample_search",
]);

/**
 * Resolve a path the way the OS would: make it absolute against the
 * workspace root, collapse "." and "..", then follow symlinks/junctions
 * via realpath. Non-existent targets (write destinations) fall back to the
 * deepest existing ancestor, re-appending the missing segments.
 */
export function resolveToolPath(p: string, workspaceRoot: string): string {
  const trimmed = p.trim();
  if (trimmed.length === 0) return workspaceRoot;
  const abs = path.isAbsolute(trimmed) ? path.normalize(trimmed) : path.resolve(workspaceRoot, trimmed);
  return realpathSafe(abs);
}

function realpathSafe(abs: string): string {
  let cur = abs;
  const tail: string[] = [];
  for (;;) {
    try {
      const real = fs.realpathSync.native(cur);
      return path.join(real, ...tail.reverse());
    } catch {
      const parent = path.dirname(cur);
      if (parent === cur) return abs; // filesystem root reached
      tail.push(path.basename(cur));
      cur = parent;
    }
  }
}

function isInsideDir(resolvedPath: string, workspaceRoot: string, dirName: string): boolean {
  const dirRoot = realpathSafe(path.join(workspaceRoot, dirName));
  const rel = path.relative(dirRoot, resolvedPath);
  if (rel === "") return true; // the directory itself
  if (path.isAbsolute(rel)) return false; // different drive on Windows
  const lower = process.platform === "win32" ? rel.toLowerCase() : rel;
  return !lower.startsWith("..") && !lower.startsWith("../");
}

function isInsideKb(resolvedPath: string, workspaceRoot: string): boolean {
  return isInsideDir(resolvedPath, workspaceRoot, "kb");
}

function isInsideAgents(resolvedPath: string, workspaceRoot: string): boolean {
  return isInsideDir(resolvedPath, workspaceRoot, "agents");
}

// Collect every path-like argument a tool call carries.
function toolPaths(tool: ToolLike): string[] {
  const out: string[] = [];
  const args = tool.args ?? {};
  for (const key of ["file_path", "path", "pattern", "target", "directory"]) {
    const v = args[key];
    if (typeof v === "string" && v.length > 0) out.push(v);
  }
  if (typeof tool.target === "string" && tool.target.length > 0) out.push(tool.target);
  return out;
}

// Pure policy function. Unit-tested in test/adapter.test.ts.
export function decideTool(
  name: string | undefined,
  tool: ToolLike,
  options: PolicyOptions = {},
): ToolDecision {
  const root = options.workspaceRoot ?? process.env.STRATA_WORKSPACE_ROOT ?? DEFAULT_WORKSPACE_ROOT;
  const n = name ?? "";
  // 1. Shell tools are NEVER auto-approved, no matter the path.
  if (SHELL_TOOLS.test(n)) return "approval";
  // 2. Web search.
  if (WEB_SEARCH_TOOLS.test(n)) return "auto";
  // 3. File tools, after full path resolution. Reads are auto-approved
  //    inside kb/ AND agents/ (specialist definitions are read-only for
  //    the agents); writes are auto-approved inside kb/ only.
  if (FILE_READ_TOOLS.test(n) || FILE_WRITE_TOOLS.test(n)) {
    const paths = toolPaths(tool);
    const isRead = FILE_READ_TOOLS.test(n);
    if (paths.length > 0 && paths.every((p) => {
      const rp = resolveToolPath(p, root);
      return isInsideKb(rp, root) || (isRead && isInsideAgents(rp, root));
    })) {
      return "auto";
    }
    return "approval";
  }
  // 4. Microsoft Learn MCP tools (explicit allow-list only).
  if (MS_LEARN_TOOLS.has(n.toLowerCase())) return "auto";
  // Anything unknown is not auto-approved.
  return "approval";
}

// ---------------------------------------------------------------------------
// V1a: tool classification (office-v2-design.md §2 #2/#3, §3)
// ---------------------------------------------------------------------------

// ToolKind is declared once, in events.ts (the event vocabulary); this file
// owns the tool-name sets that compute it.
export type { ToolKind } from "./events.ts";
import type { ToolKind } from "./events.ts";

export interface ToolClassification {
  kind: ToolKind;
  /**
   * Workspace-relative path (forward slashes) for file read/write tools, when
   * the first path-like argument resolves INSIDE the workspace. Undefined for
   * non-file tools, tools without a path argument, or paths outside the
   * workspace (we never leak absolute paths into the event stream).
   */
  path?: string;
}

/**
 * Classify a tool call for the event schema: coarse kind + workspace-relative
 * path. The tool-name sets above are the single source of truth for both the
 * approval policy and this classification.
 */
export function classifyTool(
  name: string | undefined,
  tool: ToolLike,
  workspaceRoot?: string,
): ToolClassification {
  const n = name ?? "";
  let kind: ToolKind = "other";
  if (SHELL_TOOLS.test(n)) kind = "shell";
  else if (WEB_SEARCH_TOOLS.test(n)) kind = "web";
  else if (MS_LEARN_TOOLS.has(n.toLowerCase())) kind = "learn";
  else if (FILE_READ_TOOLS.test(n)) kind = "read";
  else if (FILE_WRITE_TOOLS.test(n)) kind = "write";

  const out: ToolClassification = { kind };
  if (kind !== "read" && kind !== "write") return out;

  const paths = toolPaths(tool);
  if (paths.length === 0) return out;
  const root = workspaceRoot ?? process.env.STRATA_WORKSPACE_ROOT ?? DEFAULT_WORKSPACE_ROOT;
  const rp = resolveToolPath(paths[0], root);
  const rel = path.relative(root, rp);
  if (rel !== "" && !path.isAbsolute(rel) && !rel.startsWith("..")) {
    out.path = rel.split(path.sep).join("/");
  }
  return out;
}

// The two per-agent source counters (design §3): "searches" count search-
// shaped tools, "pages read" count fetch-shaped tools; only pages read count
// as sources. The tool_call event already carries the tool NAME, so the
// counter inputs exist; this function is the shared, tested classification
// (the raw sets in this file stay the single source of truth for the names).
export type SourceCounter = "search" | "page";

const WEB_FETCH_TOOLS = /^(web_fetch|fetch_url)$/i;
const LEARN_SEARCH_BARE = new Set(["microsoft_docs_search", "microsoft_code_sample_search"]);
const LEARN_FETCH_BARE = new Set(["microsoft_docs_fetch"]);

/** Classify a tool name for the searches/pages-read counters; null = neither. */
export function classifySource(name: string | undefined): SourceCounter | null {
  const n = name ?? "";
  if (WEB_SEARCH_TOOLS.test(n)) return "search";
  // MCP names may carry a server prefix (mcp__<server>__<tool>); compare the
  // bare tool name case-insensitively.
  const bare = n.toLowerCase().split("__").pop() ?? "";
  if (LEARN_SEARCH_BARE.has(bare)) return "search";
  if (LEARN_FETCH_BARE.has(bare) || WEB_FETCH_TOOLS.test(n)) return "page";
  return null;
}