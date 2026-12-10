import crypto from 'crypto';
import path from 'path';
import { Type } from '@google/genai';
import type { ScriptVersion, ThumbnailConcept } from '../src/types/studio.ts';
import { computeLocalMediaSha256, commitStoreUpdate, readStudioStore } from './studioDb.ts';
import {
  createApprovalGateRequest,
  registerAdditionalTools,
  type RegisteredTool,
} from './toolRegistry.ts';

function str(args: Record<string, unknown>, key: string, fallback = ''): string {
  const v = args[key];
  return typeof v === 'string' ? v.trim() : fallback;
}

const FILE_TOOLS: RegisteredTool[] = [
  {
    name: 'searchAssets',
    assignedAi: 'reference',
    permissionTier: 'auto',
    description:
      'Search across the unified WorkspaceFileAsset index, Scripts, and Notes by filename, title, kind, projectId, or sectionTag.',
    declaration: {
      name: 'searchAssets',
      description: 'Search workspace files, uploaded documents, generated thumbnails/storyboards, scripts, and notes.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          query: { type: Type.STRING, description: 'Filename, title, tag, or keyword.' },
          projectId: { type: Type.STRING, description: 'Optional project ID filter.' },
          kind: {
            type: Type.STRING,
            description: 'Optional filter: upload | generated_thumbnail | generated_storyboard | reference_link | script | note | all',
          },
          includeArchived: { type: Type.BOOLEAN, description: 'Include archived items (default false).' },
        },
      },
    },
    execute: async (args, ctx) => {
      const store = readStudioStore();
      const q = str(args, 'query').toLowerCase();
      const pid = str(args, 'projectId') || (args.projectId === '' ? '' : undefined);
      const kind = str(args, 'kind', 'all');
      const includeArchived = Boolean(args.includeArchived);

      const results: Array<Record<string, unknown>> = [];

      if (kind === 'all' || ['upload', 'generated_thumbnail', 'generated_storyboard', 'reference_link'].includes(kind)) {
        for (const a of store.fileAssets ?? []) {
          if (!includeArchived && a.archivedAt) continue;
          if (pid && a.projectId !== pid) continue;
          if (kind !== 'all' && a.kind !== kind) continue;
          if (
            q &&
            !`${a.title} ${a.fileName} ${a.sectionTag || ''} ${a.kind}`.toLowerCase().includes(q)
          ) {
            continue;
          }
          results.push({
            assetId: a.id,
            entityType: a.linkedEntityType,
            entityId: a.linkedEntityId,
            title: a.title,
            fileName: a.fileName,
            kind: a.kind,
            sectionTag: a.sectionTag,
            projectId: a.projectId,
            fileUrl: a.fileUrl,
            sha256: a.sha256,
            archivedAt: a.archivedAt,
          });
        }
      }

      if (kind === 'all' || kind === 'script') {
        for (const s of store.scripts) {
          if (!includeArchived && s.archivedAt) continue;
          if (pid && s.projectId !== pid) continue;
          if (q && !`${s.title} ${s.topic} ${s.content.slice(0, 400)}`.toLowerCase().includes(q)) continue;
          results.push({
            entityType: 'script',
            entityId: s.id,
            title: s.title,
            kind: 'script',
            status: s.status,
            projectId: s.projectId,
            archivedAt: s.archivedAt,
          });
        }
      }

      if (kind === 'all' || kind === 'note') {
        for (const n of store.notes) {
          if (!includeArchived && n.archivedAt) continue;
          if (pid && n.projectId !== pid) continue;
          if (q && !`${n.title} ${n.content}`.toLowerCase().includes(q)) continue;
          results.push({
            entityType: 'note',
            entityId: n.id,
            title: n.title,
            kind: 'note',
            projectId: n.projectId,
            archivedAt: n.archivedAt,
          });
        }
      }

      return {
        ok: true,
        assignedAi: 'reference',
        projectId: pid || ctx.projectId,
        summary: `Found ${results.length} matching workspace asset(s).`,
        data: { count: results.length, assets: results.slice(0, 30) },
      };
    },
  },
  {
    name: 'readAsset',
    assignedAi: 'reference',
    permissionTier: 'auto',
    description:
      'Read full text/metadata/versions of a specific workspace asset, script, reference, thumbnail, or note.',
    declaration: {
      name: 'readAsset',
      description: 'Inspect the full content, metadata, and versions of a workspace entity or WorkspaceFileAsset.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          entityType: {
            type: Type.STRING,
            description: 'reference | script | thumbnail | storyboard | note | file_asset',
          },
          entityId: { type: Type.STRING, description: 'Target ID or WorkspaceFileAsset ID.' },
        },
        required: ['entityId'],
      },
    },
    execute: async (args) => {
      const store = readStudioStore();
      let entityType = str(args, 'entityType');
      let entityId = str(args, 'entityId');

      const assetMatch = (store.fileAssets ?? []).find((a) => a.id === entityId);
      if (assetMatch) {
        entityType = assetMatch.linkedEntityType;
        entityId = assetMatch.linkedEntityId;
      }

      if (entityType === 'script' || entityId.startsWith('scr_')) {
        const s = store.scripts.find((x) => x.id === entityId);
        if (!s) return { ok: false, assignedAi: 'script', summary: 'Script not found.', error: 'Not found' };
        const versions = store.scriptVersions
          .filter((v) => v.scriptId === s.id)
          .map((v) => ({ id: v.id, versionNumber: v.versionNumber, label: v.label, createdAt: v.createdAt }));
        return {
          ok: true,
          assignedAi: 'script',
          targetModule: 'scripts',
          targetId: s.id,
          projectId: s.projectId,
          summary: `Read script "${s.title}" (${s.content.length} chars, ${versions.length} versions).`,
          data: { script: s, versions },
        };
      }

      if (entityType === 'thumbnail' || entityId.startsWith('thm_') || entityId.startsWith('thumb_')) {
        const t = store.thumbnailConcepts.find((x) => x.id === entityId);
        if (!t) return { ok: false, assignedAi: 'thumbnail', summary: 'Thumbnail not found.', error: 'Not found' };
        return {
          ok: true,
          assignedAi: 'thumbnail',
          targetModule: 'thumbnails',
          targetId: t.id,
          projectId: t.projectId,
          summary: `Read thumbnail "${t.title}" (${t.versions.length} versions).`,
          data: { thumbnail: t },
        };
      }

      if (entityType === 'note' || entityId.startsWith('note_')) {
        const n = store.notes.find((x) => x.id === entityId);
        if (!n) return { ok: false, assignedAi: 'main', summary: 'Note not found.', error: 'Not found' };
        return {
          ok: true,
          assignedAi: 'main',
          targetId: n.id,
          projectId: n.projectId,
          summary: `Read note "${n.title}".`,
          data: { note: n },
        };
      }

      const r = store.references.find((x) => x.id === entityId);
      if (r) {
        return {
          ok: true,
          assignedAi: 'reference',
          targetModule: 'references',
          targetId: r.id,
          projectId: r.projectId,
          summary: `Read reference "${r.title}".`,
          data: {
            reference: {
              ...r,
              extractedContent: (r.extractedContent || '').slice(0, 14000),
              transcript: (r.transcript || '').slice(0, 14000),
            },
          },
        };
      }

      return { ok: false, assignedAi: 'reference', summary: 'Asset not found.', error: 'Not found' };
    },
  },
  {
    name: 'renameAsset',
    assignedAi: 'main',
    permissionTier: 'auto',
    description:
      'Rename a workspace project, reference, script, thumbnail, or note while preserving IDs and relationships.',
    declaration: {
      name: 'renameAsset',
      description: 'Rename an existing workspace record cleanly without breaking links or history.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          entityType: {
            type: Type.STRING,
            description: 'project | reference | script | thumbnail | note',
          },
          entityId: { type: Type.STRING, description: 'Target entity ID.' },
          newTitle: { type: Type.STRING, description: 'New title.' },
        },
        required: ['entityType', 'entityId', 'newTitle'],
      },
    },
    execute: async (args) => {
      const entityType = str(args, 'entityType');
      const entityId = str(args, 'entityId');
      const newTitle = str(args, 'newTitle');
      if (!newTitle) {
        return { ok: false, assignedAi: 'main', summary: 'newTitle is required.', error: 'Missing newTitle' };
      }

      const now = new Date().toISOString();
      let found = false;
      let targetProjectId: string | undefined;

      commitStoreUpdate((curr) => {
        if (entityType === 'project') {
          return {
            ...curr,
            projects: curr.projects.map((p) => {
              if (p.id !== entityId) return p;
              found = true;
              targetProjectId = p.id;
              return { ...p, title: newTitle, updatedAt: now };
            }),
          };
        }
        if (entityType === 'reference') {
          return {
            ...curr,
            references: curr.references.map((r) => {
              if (r.id !== entityId) return r;
              found = true;
              targetProjectId = r.projectId;
              return { ...r, title: newTitle };
            }),
          };
        }
        if (entityType === 'script') {
          return {
            ...curr,
            scripts: curr.scripts.map((s) => {
              if (s.id !== entityId) return s;
              found = true;
              targetProjectId = s.projectId;
              return { ...s, title: newTitle, updatedAt: now };
            }),
          };
        }
        if (entityType === 'thumbnail') {
          return {
            ...curr,
            thumbnailConcepts: curr.thumbnailConcepts.map((t) => {
              if (t.id !== entityId) return t;
              found = true;
              targetProjectId = t.projectId;
              return { ...t, title: newTitle, updatedAt: now };
            }),
          };
        }
        if (entityType === 'note') {
          return {
            ...curr,
            notes: curr.notes.map((n) => {
              if (n.id !== entityId) return n;
              found = true;
              targetProjectId = n.projectId;
              return { ...n, title: newTitle, updatedAt: now };
            }),
          };
        }
        return curr;
      });

      if (!found) {
        return { ok: false, assignedAi: 'main', summary: `${entityType} [${entityId}] not found.`, error: 'Not found' };
      }

      return {
        ok: true,
        assignedAi: 'main',
        targetId: entityId,
        projectId: targetProjectId,
        summary: `Renamed ${entityType} [${entityId}] to "${newTitle}".`,
      };
    },
  },
  {
    name: 'moveAsset',
    assignedAi: 'main',
    permissionTier: 'auto',
    description:
      'Move an asset (reference, script, thumbnail, storyboard, or note) to another project and/or update its project sectionTag while preserving relationships.',
    declaration: {
      name: 'moveAsset',
      description: 'Move a workspace asset into a target project or sectionTag without duplicating files.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          entityType: {
            type: Type.STRING,
            description: 'reference | script | thumbnail | storyboard | note',
          },
          entityId: { type: Type.STRING, description: 'Target entity ID.' },
          targetProjectId: { type: Type.STRING, description: 'Destination project ID (empty string unlinks).' },
          sectionTag: { type: Type.STRING, description: 'Optional organization section tag (e.g. "Research", "B-Roll", "Hooks").' },
        },
        required: ['entityType', 'entityId'],
      },
    },
    execute: async (args) => {
      const entityType = str(args, 'entityType');
      const entityId = str(args, 'entityId');
      const hasProjectArg = typeof args.targetProjectId === 'string';
      const targetProjectId = hasProjectArg ? str(args, 'targetProjectId') || undefined : undefined;
      const sectionTag = str(args, 'sectionTag');

      const store = readStudioStore();
      if (targetProjectId && !store.projects.some((p) => p.id === targetProjectId)) {
        return {
          ok: false,
          assignedAi: 'main',
          summary: `Destination project [${targetProjectId}] not found.`,
          error: 'Invalid targetProjectId',
        };
      }

      const now = new Date().toISOString();
      let found = false;

      commitStoreUpdate((curr) => {
        const nextAssets = (curr.fileAssets ?? []).map((a) =>
          a.linkedEntityType === entityType && a.linkedEntityId === entityId
            ? {
                ...a,
                projectId: hasProjectArg ? targetProjectId : a.projectId,
                sectionTag: sectionTag || a.sectionTag,
                updatedAt: now,
              }
            : a
        );

        return {
          ...curr,
          fileAssets: nextAssets,
          references:
            entityType === 'reference'
              ? curr.references.map((r) => {
                  if (r.id !== entityId) return r;
                  found = true;
                  return { ...r, projectId: hasProjectArg ? targetProjectId : r.projectId };
                })
              : curr.references,
          scripts:
            entityType === 'script'
              ? curr.scripts.map((s) => {
                  if (s.id !== entityId) return s;
                  found = true;
                  return { ...s, projectId: hasProjectArg ? targetProjectId : s.projectId, updatedAt: now };
                })
              : curr.scripts,
          thumbnailConcepts:
            entityType === 'thumbnail'
              ? curr.thumbnailConcepts.map((t) => {
                  if (t.id !== entityId) return t;
                  found = true;
                  return { ...t, projectId: hasProjectArg ? targetProjectId : t.projectId, updatedAt: now };
                })
              : curr.thumbnailConcepts,
          storyboardScenes:
            entityType === 'storyboard'
              ? curr.storyboardScenes.map((sc) => {
                  if (sc.id !== entityId) return sc;
                  found = true;
                  return { ...sc, projectId: hasProjectArg ? targetProjectId : sc.projectId };
                })
              : curr.storyboardScenes,
          notes:
            entityType === 'note'
              ? curr.notes.map((n) => {
                  if (n.id !== entityId) return n;
                  found = true;
                  return { ...n, projectId: hasProjectArg ? targetProjectId : n.projectId, updatedAt: now };
                })
              : curr.notes,
        };
      });

      if (!found) {
        return { ok: false, assignedAi: 'main', summary: `${entityType} [${entityId}] not found.`, error: 'Not found' };
      }

      return {
        ok: true,
        assignedAi: 'main',
        targetId: entityId,
        projectId: targetProjectId,
        summary: `Moved ${entityType} [${entityId}]${targetProjectId ? ` to project [${targetProjectId}]` : ''}${sectionTag ? ` (section: ${sectionTag})` : ''}.`,
      };
    },
  },
  {
    name: 'linkAssetToProject',
    assignedAi: 'main',
    permissionTier: 'auto',
    description: 'Link an existing reference, script, thumbnail, storyboard scene, or note to a Project without duplicating files.',
    declaration: {
      name: 'linkAssetToProject',
      description: 'Attach an existing asset to a project without duplicating files.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          entityType: { type: Type.STRING, description: 'reference | script | thumbnail | storyboard | note' },
          entityId: { type: Type.STRING, description: 'Asset ID.' },
          projectId: { type: Type.STRING, description: 'Target project ID.' },
        },
        required: ['entityType', 'entityId', 'projectId'],
      },
    },
    execute: async (args, ctx) => {
      const moveTool = FILE_TOOLS.find((t) => t.name === 'moveAsset')!;
      return moveTool.execute(
        {
          entityType: args.entityType,
          entityId: args.entityId,
          targetProjectId: args.projectId,
        },
        ctx
      );
    },
  },
  {
    name: 'organizeProjectAssets',
    assignedAi: 'main',
    permissionTier: 'auto',
    description:
      'Organize and categorize assets inside a project (assign clean sectionTags and auto-link matching ungrouped references/notes/thumbnails by title keywords without overwriting existing links).',
    declaration: {
      name: 'organizeProjectAssets',
      description: 'Cleanly organize project asset section tags and safely link unattached matching assets.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          projectId: { type: Type.STRING, description: 'Project ID to organize.' },
        },
        required: ['projectId'],
      },
    },
    execute: async (args) => {
      const pid = str(args, 'projectId');
      const store = readStudioStore();
      const proj = store.projects.find((p) => p.id === pid && !p.archivedAt);
      if (!proj) {
        return { ok: false, assignedAi: 'main', summary: 'Project not found.', error: 'Invalid projectId' };
      }

      const keywords = proj.title
        .toLowerCase()
        .split(/\s+/)
        .filter((w) => w.length >= 4);
      let linkedCount = 0;
      let taggedCount = 0;

      const matchesProject = (text: string) =>
        keywords.length > 0 && keywords.some((kw) => text.toLowerCase().includes(kw));

      commitStoreUpdate((curr) => {
        const nextRefs = curr.references.map((r) => {
          if (!r.projectId && !r.archivedAt && matchesProject(`${r.title} ${r.description} ${r.tags.join(' ')}`)) {
            linkedCount += 1;
            return { ...r, projectId: pid };
          }
          return r;
        });
        const nextScripts = curr.scripts.map((s) => {
          if (!s.projectId && !s.archivedAt && matchesProject(`${s.title} ${s.topic}`)) {
            linkedCount += 1;
            return { ...s, projectId: pid };
          }
          return s;
        });
        const nextThumbs = curr.thumbnailConcepts.map((t) => {
          if (!t.projectId && !t.archivedAt && matchesProject(`${t.title} ${t.videoTopic}`)) {
            linkedCount += 1;
            return { ...t, projectId: pid };
          }
          return t;
        });
        const nextAssets = (curr.fileAssets ?? []).map((a) => {
          if (a.projectId === pid && !a.sectionTag) {
            taggedCount += 1;
            return {
              ...a,
              sectionTag:
                a.kind === 'generated_thumbnail'
                  ? 'Thumbnails'
                  : a.kind === 'generated_storyboard'
                  ? 'Storyboards'
                  : 'Research',
            };
          }
          return a;
        });
        return {
          ...curr,
          references: nextRefs,
          scripts: nextScripts,
          thumbnailConcepts: nextThumbs,
          fileAssets: nextAssets,
        };
      });

      return {
        ok: true,
        assignedAi: 'main',
        targetModule: 'projects',
        targetId: pid,
        projectId: pid,
        summary: `Organized project "${proj.title}": linked ${linkedCount} matching unassigned item(s) and categorized ${taggedCount} asset section tag(s).`,
        data: { linkedCount, taggedCount },
      };
    },
  },
  {
    name: 'findDuplicates',
    assignedAi: 'reference',
    permissionTier: 'auto',
    description:
      'Scan WorkspaceFileAssets and References using SHA-256 checksums and file/title similarity to detect duplicate uploads or duplicate records.',
    declaration: {
      name: 'findDuplicates',
      description: 'Detect duplicate files and duplicate asset records by SHA-256 hash and filename/title.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          projectId: { type: Type.STRING, description: 'Optional project ID scope.' },
        },
      },
    },
    execute: async (args) => {
      const store = readStudioStore();
      const pid = str(args, 'projectId');
      const byHash = new Map<string, Array<{ id: string; title: string; fileName: string; kind: string }>>();
      const byName = new Map<string, Array<{ id: string; title: string; fileName: string; kind: string }>>();

      for (const a of store.fileAssets ?? []) {
        if (a.archivedAt) continue;
        if (pid && a.projectId !== pid) continue;
        const hash = a.sha256 || (a.fileUrl?.startsWith('/api/media/') ? computeLocalMediaSha256(a.fileUrl).sha256 : undefined);
        if (hash) {
          const list = byHash.get(hash) ?? [];
          list.push({ id: a.linkedEntityId, title: a.title, fileName: a.fileName, kind: a.kind });
          byHash.set(hash, list);
        }
        const normName = path.basename(a.fileName || a.title).toLowerCase().trim();
        if (normName) {
          const list = byName.get(normName) ?? [];
          list.push({ id: a.linkedEntityId, title: a.title, fileName: a.fileName, kind: a.kind });
          byName.set(normName, list);
        }
      }

      const exactHashDuplicates = [...byHash.entries()]
        .filter(([, list]) => list.length > 1)
        .map(([sha256, items]) => ({ sha256, items }));

      const matchingNameDuplicates = [...byName.entries()]
        .filter(([, list]) => list.length > 1)
        .map(([name, items]) => ({ name, items }));

      return {
        ok: true,
        assignedAi: 'reference',
        summary: `Duplicate scan complete: ${exactHashDuplicates.length} exact SHA-256 group(s), ${matchingNameDuplicates.length} matching filename group(s).`,
        data: { exactHashDuplicates, matchingNameDuplicates },
      };
    },
  },
  {
    name: 'restoreVersion',
    assignedAi: 'script',
    permissionTier: 'auto',
    description:
      'Restore a previous ScriptVersion or ThumbnailVersion non-destructively (creates a safety snapshot first).',
    declaration: {
      name: 'restoreVersion',
      description: 'Restore an earlier saved version of a script or thumbnail while preserving current work as a new snapshot.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          entityType: { type: Type.STRING, description: 'script | thumbnail' },
          entityId: { type: Type.STRING, description: 'Script ID or ThumbnailConcept ID.' },
          versionId: { type: Type.STRING, description: 'ScriptVersion ID or ThumbnailVersion ID.' },
        },
        required: ['entityType', 'entityId', 'versionId'],
      },
    },
    execute: async (args) => {
      const entityType = str(args, 'entityType');
      const entityId = str(args, 'entityId');
      const versionId = str(args, 'versionId');
      const now = new Date().toISOString();

      if (entityType === 'script') {
        const store = readStudioStore();
        const script = store.scripts.find((s) => s.id === entityId);
        const ver = store.scriptVersions.find((v) => v.id === versionId && v.scriptId === entityId);
        if (!script || !ver) {
          return { ok: false, assignedAi: 'script', summary: 'Script or version not found.', error: 'Not found' };
        }
        const existingVersions = store.scriptVersions.filter((v) => v.scriptId === entityId);
        const nextNum = existingVersions.reduce((m, v) => Math.max(m, v.versionNumber), 0) + 1;
        const safetyId = `ver_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
        const restoredId = `ver_${(Date.now() + 1).toString(36)}_${crypto.randomBytes(2).toString('hex')}`;

        const safetyVer: ScriptVersion = {
          id: safetyId,
          scriptId: entityId,
          versionNumber: nextNum,
          label: 'Pre-Restore Snapshot',
          content: script.content,
          summary: 'Auto-saved before restoring previous version.',
          createdAt: now,
        };
        const restoredVer: ScriptVersion = {
          id: restoredId,
          scriptId: entityId,
          versionNumber: nextNum + 1,
          label: `Restored from v${ver.versionNumber}`,
          content: ver.content,
          summary: `Restored v${ver.versionNumber} (${ver.label}) via AI Workspace Manager.`,
          createdAt: now,
        };

        commitStoreUpdate((curr) => ({
          ...curr,
          scripts: curr.scripts.map((s) =>
            s.id === entityId
              ? { ...s, content: ver.content, currentVersionId: restoredId, updatedAt: now }
              : s
          ),
          scriptVersions: [restoredVer, safetyVer, ...curr.scriptVersions],
        }));

        return {
          ok: true,
          assignedAi: 'script',
          targetModule: 'scripts',
          targetId: entityId,
          projectId: script.projectId,
          summary: `Restored script "${script.title}" to v${ver.versionNumber} ("${ver.label}") with a safety snapshot.`,
        };
      }

      if (entityType === 'thumbnail') {
        const store = readStudioStore();
        const th = store.thumbnailConcepts.find((t) => t.id === entityId);
        const ver = th?.versions.find((v) => v.id === versionId);
        if (!th || !ver) {
          return { ok: false, assignedAi: 'thumbnail', summary: 'Thumbnail or version not found.', error: 'Not found' };
        }
        const nextNum = th.versions.reduce((m, v) => Math.max(m, v.versionNumber), 0) + 1;
        const restoredVer: ThumbnailConcept['versions'][number] = {
          id: `tver_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
          versionNumber: nextNum,
          label: `Restored v${ver.versionNumber}`,
          mainVisualConcept: ver.mainVisualConcept,
          textOverlay: ver.textOverlay,
          compositionNotes: ver.compositionNotes,
          colorAndLightingNotes: ver.colorAndLightingNotes,
          generatedImageUrl: ver.generatedImageUrl,
          createdAt: now,
        };
        commitStoreUpdate((curr) => ({
          ...curr,
          thumbnailConcepts: curr.thumbnailConcepts.map((t) =>
            t.id === entityId
              ? {
                  ...t,
                  mainVisualConcept: ver.mainVisualConcept,
                  textOverlay: ver.textOverlay,
                  generatedImageUrl: ver.generatedImageUrl || t.generatedImageUrl,
                  versions: [restoredVer, ...t.versions],
                  updatedAt: now,
                }
              : t
          ),
        }));
        return {
          ok: true,
          assignedAi: 'thumbnail',
          targetModule: 'thumbnails',
          targetId: entityId,
          projectId: th.projectId,
          summary: `Restored thumbnail "${th.title}" to v${ver.versionNumber}.`,
        };
      }

      return { ok: false, assignedAi: 'main', summary: 'Unsupported entityType for restoreVersion.', error: 'Invalid entityType' };
    },
  },
  {
    name: 'archiveAssetToTrash',
    assignedAi: 'main',
    permissionTier: 'approval_required',
    description:
      'Queue a reversible Archive/Trash request (sets archivedAt once approved by CEO) for a project, script, reference, thumbnail, or note.',
    declaration: {
      name: 'archiveAssetToTrash',
      description: 'Request CEO approval to move a workspace asset or project to reversible Archive/Trash.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          entityType: {
            type: Type.STRING,
            description: 'project | script | reference | thumbnail | note',
          },
          entityId: { type: Type.STRING, description: 'Target ID to archive.' },
          reason: { type: Type.STRING, description: 'Why archiving is recommended.' },
        },
        required: ['entityType', 'entityId'],
      },
    },
    execute: async (args, ctx) => {
      const entityType = str(args, 'entityType') as 'project' | 'script' | 'reference' | 'thumbnail' | 'note';
      const entityId = str(args, 'entityId');
      const reason = str(args, 'reason', 'Requested via Main AI Workspace Manager.');
      const store = readStudioStore();

      const labelMap: Record<string, string | undefined> = {
        project: store.projects.find((p) => p.id === entityId)?.title,
        script: store.scripts.find((s) => s.id === entityId)?.title,
        reference: store.references.find((r) => r.id === entityId)?.title,
        thumbnail: store.thumbnailConcepts.find((t) => t.id === entityId)?.title,
        note: store.notes.find((n) => n.id === entityId)?.title,
      };
      const entityTitle = labelMap[entityType];
      if (!entityTitle) {
        return { ok: false, assignedAi: 'main', summary: `${entityType} [${entityId}] not found.`, error: 'Not found' };
      }

      const approval = createApprovalGateRequest({
        runId: ctx.runId,
        conversationId: ctx.conversationId,
        requestedByAi: 'main',
        actionType: 'archive',
        toolName: 'archiveAssetToTrash',
        title: `Archive ${entityType}: "${entityTitle}"`,
        summary: `Reversible move to Archive/Trash. Reason: ${reason}`,
        targetEntityType: entityType,
        targetEntityId: entityId,
        projectId: ctx.projectId,
        payload: { reason },
      });

      return {
        ok: true,
        approvalRequired: true,
        approvalRequest: approval,
        assignedAi: 'main',
        targetId: entityId,
        summary: `Queued CEO approval [${approval.id}] to archive ${entityType} "${entityTitle}".`,
      };
    },
  },
  {
    name: 'requestPermanentDelete',
    assignedAi: 'main',
    permissionTier: 'approval_required',
    description:
      'Queue a mandatory CEO Approval Request before permanently deleting any project, script, reference, thumbnail, storyboard scene, note, or conversation.',
    declaration: {
      name: 'requestPermanentDelete',
      description: 'Request mandatory CEO confirmation to permanently delete an entity. Never deletes immediately.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          entityType: {
            type: Type.STRING,
            description: 'project | script | reference | thumbnail | storyboard | note | conversation',
          },
          entityId: { type: Type.STRING, description: 'Target entity ID.' },
          reason: { type: Type.STRING, description: 'Explanation for permanent deletion.' },
        },
        required: ['entityType', 'entityId'],
      },
    },
    execute: async (args, ctx) => {
      const entityType = str(args, 'entityType') as
        | 'project'
        | 'script'
        | 'reference'
        | 'thumbnail'
        | 'storyboard'
        | 'note'
        | 'conversation';
      const entityId = str(args, 'entityId');
      const reason = str(args, 'reason', 'Permanent deletion requested.');

      const approval = createApprovalGateRequest({
        runId: ctx.runId,
        conversationId: ctx.conversationId,
        requestedByAi: 'main',
        actionType: 'delete',
        toolName: 'requestPermanentDelete',
        title: `Permanently delete ${entityType} [${entityId}]`,
        summary: `Irreversible deletion requested. Reason: ${reason}. Approve in CEO Approvals to execute.`,
        targetEntityType: entityType,
        targetEntityId: entityId,
        projectId: ctx.projectId,
        payload: { reason },
      });

      return {
        ok: true,
        approvalRequired: true,
        approvalRequest: approval,
        assignedAi: 'main',
        targetId: entityId,
        summary: `CEO approval [${approval.id}] is required before permanently deleting ${entityType} [${entityId}].`,
      };
    },
  },
  {
    name: 'restoreFromArchive',
    assignedAi: 'main',
    permissionTier: 'auto',
    description: 'Restore a previously archived project, script, reference, thumbnail, or note back to active workspace.',
    declaration: {
      name: 'restoreFromArchive',
      description: 'Restore an archived workspace item back to active visibility.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          entityType: { type: Type.STRING, description: 'project | script | reference | thumbnail | note' },
          entityId: { type: Type.STRING, description: 'Target entity ID.' },
        },
        required: ['entityType', 'entityId'],
      },
    },
    execute: async (args) => {
      const entityType = str(args, 'entityType');
      const entityId = str(args, 'entityId');
      let restored = false;
      commitStoreUpdate((curr) => ({
        ...curr,
        projects:
          entityType === 'project'
            ? curr.projects.map((x) => {
                if (x.id !== entityId) return x;
                restored = true;
                return { ...x, archivedAt: undefined, status: x.status === 'Archived' ? 'Planning' : x.status };
              })
            : curr.projects,
        scripts:
          entityType === 'script'
            ? curr.scripts.map((x) => {
                if (x.id !== entityId) return x;
                restored = true;
                return { ...x, archivedAt: undefined };
              })
            : curr.scripts,
        references:
          entityType === 'reference'
            ? curr.references.map((x) => {
                if (x.id !== entityId) return x;
                restored = true;
                return { ...x, archivedAt: undefined };
              })
            : curr.references,
        thumbnailConcepts:
          entityType === 'thumbnail'
            ? curr.thumbnailConcepts.map((x) => {
                if (x.id !== entityId) return x;
                restored = true;
                return { ...x, archivedAt: undefined };
              })
            : curr.thumbnailConcepts,
        notes:
          entityType === 'note'
            ? curr.notes.map((x) => {
                if (x.id !== entityId) return x;
                restored = true;
                return { ...x, archivedAt: undefined };
              })
            : curr.notes,
      }));
      if (!restored) {
        return { ok: false, assignedAi: 'main', summary: `${entityType} [${entityId}] not found.`, error: 'Not found' };
      }
      return {
        ok: true,
        assignedAi: 'main',
        targetId: entityId,
        summary: `Restored ${entityType} [${entityId}] from Archive.`,
      };
    },
  },
];

let phase4Registered = false;
export function registerPhase4FileTools(): void {
  if (phase4Registered) return;
  phase4Registered = true;
  registerAdditionalTools(FILE_TOOLS);
}
