import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';

import { recoverSceneAnimations, SceneShape, type Scene } from '../schemas/scene/index.js';
import { buildLocalMixedAudioTrack } from './audioMixer.js';
import { prepareLocalDeterministicMedia } from './deterministicMedia.js';
import {
	audioRangesForRenderRanges,
	resolveEffectiveRenderRanges,
	type EffectiveRenderRange
} from './renderRanges.js';
import { resolveAgentRenderPlan, type AgentRenderPlan } from './renderPlan.js';
import { discoverSceneFonts } from './sceneFonts.js';
import { muxAudioWithVideo, PipeFrameEncoder } from './streamingEncoder.js';
import {
	attachPageDiagnostics,
	buildEmptyRangeResult,
	buildRenderDiagnostic,
	buildRendererOptions,
	buildResolveAliases,
	assertRangeFrameRate,
	createFrameWriter,
	DEFAULT_FRAME_TIMEOUT_MS,
	DEFAULT_INIT_TIMEOUT_MS,
	initRenderPage,
	renderFrameRanges,
	renderSparseFrames,
	resolveFrameRanges,
	resolveRenderTimes,
	resolveMediaDiagnosticsPath,
	resolveTmpParent,
	resolveTransport,
	withPhaseTimeout
} from './localRenderSteps.js';

export type LocalRenderModulePaths = {
	vite?: string;
	svelteVitePlugin?: string;
	playwright?: string;
	nodeModules?: string;
};

export type LocalRenderOptions = {
	scene: unknown;
	output: string;
	framesOnly?: boolean;
	frameIndices: number[];
	fps: number;
	imageFormat?: 'png' | 'jpg' | 'jpeg';
	imageQuality?: number;
	audioOverride?: string;
	keepFrames?: boolean;
	skipDuplicates?: boolean;
	streamEncode?: boolean;
	crf?: number;
	preset?: string;
	renderPlan?: AgentRenderPlan;
	tmpDir?: string;
	packageRoot?: string;
	modulePaths?: LocalRenderModulePaths;
	chromiumPath?: string;
	serverRendererMode?: 'canvas' | 'webgl';
	preferWebGL2?: boolean;
	powerPreference?: 'default' | 'high-performance' | 'low-power';
	mediaDiagnostics?: boolean;
	explain?: Array<{ componentId: string; frame: number }>;
	environment?: 'client' | 'server';
	/** Limit for one ffmpeg extraction of media frames, in ms. Default 600000; 0 turns it off. */
	mediaTimeoutMs?: number;
	/** Limit for the page to build the scene, in ms. Default 120000; 0 turns it off. */
	initTimeoutMs?: number;
	/** Limit for the page to deliver the next frame, in ms. Default 120000; 0 turns it off. */
	frameTimeoutMs?: number;
};

export type LocalRenderResult = {
	ok: true;
	scene: {
		id: string;
		width: number;
		height: number;
		duration: number;
		fps: number;
	};
	frames: {
		count: number;
		dir: string;
		items: Array<{ frame: number; time: number; path: string | null; isDuplicate: boolean }>;
		transport: 'range-binding' | 'sparse-evaluate' | 'range-binding-stream-encode';
		skippedDuplicates: number;
	};
	output: string;
	encoded: boolean;
	encoding:
		| { mode: 'none' | 'frame-sequence' }
		| { mode: 'image2pipe'; elapsedMs: number; audioMuxed: boolean };
	audio: {
		/** `silent`: a range render where nothing sounds still gets a silent track of its length. */
		mode: 'none' | 'override' | 'mixed' | 'silent' | 'primary-fallback';
		selectedSources: number;
		skippedSources: number;
		plannedSources: number;
		path?: string;
	};
	mediaDiagnosticsPath: string | null;
	mediaDiagnostics: Array<Record<string, unknown>>;
	explanations?: Array<Record<string, unknown> | null>;
	runtimeErrors?: string[];
};

const currentFile = fileURLToPath(import.meta.url);
const currentDir = path.dirname(currentFile);
const defaultPackageRoot = path.resolve(currentDir, '..', '..');

const isRemoteUrl = (value: string | undefined): boolean =>
	typeof value === 'string' && /^[a-z]+:\/\//i.test(value) && !value.startsWith('file://');

export const localPathFromUrl = (value: string | undefined): string | undefined => {
	if (!value || typeof value !== 'string') return undefined;
	if (value.startsWith('file://')) return fileURLToPath(value);
	if (isRemoteUrl(value) || value.startsWith('data:')) return undefined;
	if (path.isAbsolute(value)) return existsSync(value) ? value : undefined;
	return path.resolve(value);
};

const extensionForMedia = (filePath: string): string => path.extname(filePath) || '.bin';

const normalizeImageFormat = (value: string | undefined): 'png' | 'jpg' => {
	const resolved = value ?? 'png';
	if (resolved === 'png' || resolved === 'jpg') return resolved;
	if (resolved === 'jpeg') return 'jpg';
	throw new Error('imageFormat must be png, jpg, or jpeg.');
};

export const eventEmitter3ShimSource = `export default class EventEmitter{constructor(){this._events=new Map();}_add(name,fn,context,once){if(typeof fn!=='function')throw new TypeError('The listener must be a function');const list=this._events.get(name)||[];list.push({fn,context:context===undefined?this:context,once});this._events.set(name,list);return this;}on(name,fn,context){return this._add(name,fn,context,false);}addListener(name,fn,context){return this.on(name,fn,context);}once(name,fn,context){return this._add(name,fn,context,true);}off(name,fn,context,once){return this.removeListener(name,fn,context,once);}removeListener(name,fn,context,once){const list=this._events.get(name);if(!list)return this;if(fn===undefined){this._events.delete(name);return this;}const next=list.filter((listener)=>listener.fn!==fn||(context!==undefined&&listener.context!==context)||(once!==undefined&&listener.once!==once));if(next.length)this._events.set(name,next);else this._events.delete(name);return this;}removeAllListeners(name){if(name===undefined)this._events.clear();else this._events.delete(name);return this;}emit(name,...args){const list=this._events.get(name);if(!list?.length)return false;for(const listener of [...list]){if(listener.once)this.removeListener(name,listener.fn,listener.context,true);listener.fn.apply(listener.context,args);}return true;}listeners(name){return (this._events.get(name)||[]).map((listener)=>listener.fn);}listenerCount(name){return this._events.get(name)?.length||0;}eventNames(){return [...this._events.keys()];}}
export { EventEmitter };
`;

export const normalizeImageQuality = (value: number | undefined, fallback = 0.92): number => {
	if (value === undefined) return fallback;
	if (!Number.isFinite(value)) throw new Error('imageQuality must be a finite number.');
	if (value < 0) throw new Error('imageQuality must be >= 0.');
	if (value <= 1) return value;
	if (value <= 100) return value / 100;
	throw new Error('imageQuality must be in 0..1 or 0..100 percent form.');
};

const framePattern = (framesDir: string, imageFormat: string): string =>
	path.join(framesDir, `frame-%06d.${imageFormat}`);

const runCommand = async (command: string, args: string[]): Promise<void> => {
	await new Promise<void>((resolve, reject) => {
		const child = spawn(command, args, { stdio: 'inherit' });
		child.on('error', reject);
		child.on('close', (code) => {
			if (code === 0) resolve();
			else reject(new Error(`${command} exited with code ${code}.`));
		});
	});
};

const encodeFrames = async (input: {
	framesDir: string;
	output: string;
	fps: number;
	imageFormat: 'png' | 'jpg';
	audioInput?: string;
}): Promise<void> => {
	const args = [
		'-y',
		'-framerate',
		String(input.fps),
		'-i',
		framePattern(input.framesDir, input.imageFormat)
	];
	if (input.audioInput) {
		args.push('-i', input.audioInput, '-map', '0:v:0', '-map', '1:a:0?', '-shortest');
	}
	args.push(
		'-c:v',
		'libx264',
		'-pix_fmt',
		'yuv420p',
		'-movflags',
		'+faststart',
		'-crf',
		'18',
		input.output
	);
	await runCommand(process.env.FFMPEG_PATH || 'ffmpeg', args);
};

const importFromOptionalPaths = async (
	moduleName: string,
	envName: string,
	modulePaths: LocalRenderModulePaths = {}
): Promise<any> => {
	try {
		return await import(moduleName);
	} catch (initialError) {
		const configured =
			moduleName === 'vite'
				? modulePaths.vite
				: moduleName === '@sveltejs/vite-plugin-svelte'
					? modulePaths.svelteVitePlugin
					: moduleName === 'playwright'
						? modulePaths.playwright
						: undefined;
		const extraPaths = [
			configured,
			modulePaths.nodeModules,
			process.env[envName],
			process.env.VISUALFRIES_NODE_MODULES
		].filter(Boolean) as string[];
		for (const moduleDir of extraPaths) {
			try {
				const require = createRequire(import.meta.url);
				const resolved = require.resolve(moduleName, { paths: [moduleDir] });
				return await import(pathToFileURL(resolved).toString());
			} catch {
				// Try next path.
			}
		}
		throw initialError;
	}
};

const resolveModulePathFromOptionalPaths = (
	moduleName: string,
	envName: string,
	modulePaths: LocalRenderModulePaths = {},
	fallback?: string
): string => {
	const configured =
		moduleName === 'vite'
			? modulePaths.vite
			: moduleName === '@sveltejs/vite-plugin-svelte'
				? modulePaths.svelteVitePlugin
				: moduleName === 'playwright'
					? modulePaths.playwright
					: undefined;
	const extraPaths = [
		configured,
		modulePaths.nodeModules,
		process.env[envName],
		process.env.VISUALFRIES_NODE_MODULES
	].filter(Boolean) as string[];
	const require = createRequire(import.meta.url);
	for (const moduleDir of extraPaths) {
		try {
			return require.resolve(moduleName, { paths: [moduleDir] });
		} catch {
			// Try next path.
		}
	}
	try {
		return require.resolve(moduleName);
	} catch {
		if (fallback) return fallback;
		throw new Error(
			`Could not resolve ${moduleName}. Pass modulePaths.nodeModules or set VISUALFRIES_NODE_MODULES.`
		);
	}
};

const copyLocalMediaToRenderRoot = async (
	scene: Scene,
	renderRoot: string,
	baseUrl: string
): Promise<Scene> => {
	const cloned = structuredClone(scene);
	const mediaDir = path.join(renderRoot, 'media');
	await fs.mkdir(mediaDir, { recursive: true });
	const copied = new Map<string, string>();
	let index = 0;

	const rewriteUrl = async (value: string | undefined): Promise<string | undefined> => {
		if (!value) return value;
		const localPath = localPathFromUrl(value);
		if (!localPath || !existsSync(localPath)) return value;
		if (copied.has(localPath)) return copied.get(localPath);

		index += 1;
		const targetName = `${String(index).padStart(3, '0')}${extensionForMedia(localPath)}`;
		const targetPath = path.join(mediaDir, targetName);
		await fs.copyFile(localPath, targetPath);
		const servedUrl = new URL(`/media/${targetName}`, baseUrl).toString();
		copied.set(localPath, servedUrl);
		return servedUrl;
	};

	for (const asset of cloned.assets ?? []) {
		asset.url = (await rewriteUrl(asset.url)) ?? asset.url;
	}
	if (cloned.settings.audio?.src) {
		cloned.settings.audio.src =
			(await rewriteUrl(cloned.settings.audio.src)) ?? cloned.settings.audio.src;
	}
	for (const layer of cloned.layers ?? []) {
		for (const component of layer.components ?? []) {
			if ('source' in component && component.source?.url) {
				component.source.url = (await rewriteUrl(component.source.url)) ?? component.source.url;
			}
			if ('source' in component && component.source?.streamUrl) {
				component.source.streamUrl =
					(await rewriteUrl(component.source.streamUrl)) ?? component.source.streamUrl;
			}
		}
	}

	return cloned;
};

const findPrimaryAudioInput = (scene: Scene): string | undefined => {
	const audioSrc = localPathFromUrl(scene.settings.audio?.src);
	if (audioSrc && existsSync(audioSrc)) return audioSrc;
	if (isRemoteUrl(scene.settings.audio?.src)) return scene.settings.audio?.src;

	for (const asset of scene.assets ?? []) {
		if (asset.type !== 'VIDEO') continue;
		const localPath = localPathFromUrl(asset.url);
		if (localPath && existsSync(localPath)) return localPath;
		if (isRemoteUrl(asset.url)) return asset.url;
	}
	return undefined;
};

const resolveAudioInput = (value: string | undefined): string | undefined => {
	if (!value || value === 'none') return undefined;
	return isRemoteUrl(value) ? value : path.resolve(value);
};

const writeRenderClient = async (rootDir: string): Promise<void> => {
	await fs.writeFile(
		path.join(rootDir, 'index.html'),
		`<!doctype html><html><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><link rel="icon" href="data:," /><title>VisualFries Local Renderer</title><style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#000}#vf-root{position:relative;overflow:hidden;background:#000}</style></head><body><div id="vf-root"></div><script type="module" src="/render-client.js"></script></body></html>`,
		'utf8'
	);
	await fs.writeFile(
		path.join(rootDir, 'node-url-shim.js'),
		`export function parse(value){try{const u=new URL(value,globalThis.location?.href||'http://localhost/');return{protocol:u.protocol,slashes:value.includes('//'),auth:u.username?u.username+(u.password?':'+u.password:''):null,host:u.host,port:u.port,hostname:u.hostname,hash:u.hash,search:u.search,query:u.search?u.search.slice(1):null,pathname:u.pathname,path:u.pathname+u.search,href:u.href};}catch{return{href:String(value),path:String(value),pathname:String(value),query:null,search:null,hash:null};}}\nexport function format(value){if(typeof value==='string')return value;if(value?.href)return value.href;return String((value?.protocol||'')+(value?.slashes?'//':'')+(value?.host||'')+(value?.pathname||value?.path||'')+(value?.search||'')+(value?.hash||''));}\nexport function resolve(from,to){return new URL(to,from||globalThis.location?.href||'http://localhost/').toString();}\nexport default{parse,format,resolve};\n`,
		'utf8'
	);
	await fs.writeFile(path.join(rootDir, 'eventemitter3-shim.js'), eventEmitter3ShimSource, 'utf8');
	await fs.writeFile(
		path.join(rootDir, 'md5-shim.js'),
		`export default function md5(value){const text=typeof value==='string'?value:JSON.stringify(value);let h1=0x811c9dc5,h2=0x9e3779b9;for(let i=0;i<text.length;i++){const c=text.charCodeAt(i);h1^=c;h1=Math.imul(h1,0x01000193);h2^=c+(h1>>>0);h2=Math.imul(h2,0x85ebca6b);}return ((h1>>>0).toString(16).padStart(8,'0')+(h2>>>0).toString(16).padStart(8,'0')).repeat(2);}\n`,
		'utf8'
	);
	await fs.writeFile(
		path.join(rootDir, 'gifuct-js-shim.js'),
		`const unsupported=()=>{throw new Error('Browser GIF decoding is unavailable in the local deterministic renderer. Use the predecoded deterministic media path.');};\nexport const parseGIF=unsupported;\nexport const decompressFrames=unsupported;\nexport const decompressFrame=unsupported;\nexport default{parseGIF,decompressFrames,decompressFrame};\n`,
		'utf8'
	);
	await fs.writeFile(
		path.join(rootDir, 'render-client.js'),
		`import { createSceneBuilder } from 'visualfries-runtime';
const root = document.getElementById('vf-root');
let builder;
let scene;
let deterministicMediaPayload;
async function blobToDataUrl(blob){return await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onerror=()=>reject(reader.error);reader.onload=()=>resolve(reader.result);reader.readAsDataURL(blob);});}
async function framePayloadToDataUrl(frame){if(typeof frame==='string')return frame.startsWith('data:')?frame:'data:image/png;base64,'+frame;if(frame instanceof Blob)return await blobToDataUrl(frame);if(frame instanceof ArrayBuffer){const bytes=new Uint8Array(frame);let binary='';for(let index=0;index<bytes.length;index+=1)binary+=String.fromCharCode(bytes[index]);return 'data:image/png;base64,'+btoa(binary);}throw new Error('Unsupported VisualFries frame payload.');}
window.__VISUALFRIES_RENDER__={
	async init(){
		const rawScene=await fetch('/scene.json').then((response)=>response.json());
		const rendererOptions=await fetch('/renderer-options.json').then((response)=>response.json()).catch(()=>({}));
		const fonts=await fetch('/fonts.json').then((response)=>response.ok?response.json():[]).catch(()=>[]);
		try{deterministicMediaPayload=await fetch('/deterministic-media.json').then((response)=>response.ok?response.json():null);}catch{deterministicMediaPayload=null;}
		scene=rawScene;
		root.style.width=scene.settings.width+'px';
		root.style.height=scene.settings.height+'px';
		const deterministicProvider=deterministicMediaPayload?.frameManifest?{async getFrame(request){const url=deterministicMediaPayload.frameManifest?.[request.componentId]?.[String(request.frameIndex)];if(!url)return null;return{kind:'url',cacheKey:request.componentId+':'+request.frameIndex+':'+url,url};}}:undefined;
		const serverRendererMode=rendererOptions.serverRendererMode==='webgl'?'webgl':'canvas';
		builder=await createSceneBuilder(scene,root,{fonts,environment:rendererOptions.environment==='client'?'client':'server',autoPlay:false,loop:false,scale:1,forceCanvas:rendererOptions.environment==='client'?false:serverRendererMode!=='webgl',serverRendererMode,preferWebGL2:rendererOptions.preferWebGL2!==false,powerPreference:rendererOptions.powerPreference||'high-performance',deterministicMedia:{enabled:Boolean(deterministicProvider),strict:Boolean(deterministicProvider&&deterministicMediaPayload?.mediaDeterministicStrict),diagnostics:Boolean(deterministicProvider&&deterministicMediaPayload?.diagnosticsEnabled),provider:deterministicProvider}});
		await builder.seek(0);
		return{id:scene.id,width:scene.settings.width,height:scene.settings.height,duration:scene.settings.duration,fps:scene.settings.fps??30};
	},
	async renderFrame({time,imageFormat,imageQuality}){if(!builder)throw new Error('VisualFries renderer is not initialized.');await builder.seek(time);const frame=await builder.renderFrame(undefined,'blob',1,{imageFormat,imageQuality});return await framePayloadToDataUrl(frame);},
	async explainFrame({componentId,time}){if(!builder)throw new Error('VisualFries renderer is not initialized.');await builder.seek(time);return builder.explainComponentState(componentId);},
	async seek({time}){if(!builder)throw new Error('VisualFries renderer is not initialized.');await builder.seek(time);return true;},
	async renderFrameRange({fromFrame,toFrame,imageFormat,imageQuality,skipDuplicates}){if(!builder)throw new Error('VisualFries renderer is not initialized.');if(!window.__VISUALFRIES_FRAME_WRITER__)throw new Error('VisualFries frame writer binding is not available.');return await builder.renderFrameRange({fromFrame,toFrame,format:'blob',quality:1,imageFormat,imageQuality,skipDuplicates,onFrame:async({frameIndex,frame,isDuplicate,mimeType,release})=>{const dataUrl=isDuplicate?undefined:await framePayloadToDataUrl(frame);await window.__VISUALFRIES_FRAME_WRITER__({frameIndex,isDuplicate,mimeType,dataUrl});release();}});},
	async destroy(){await builder?.destroy?.();builder=undefined;}
};`,
		'utf8'
	);
};

const writeEarcutShim = async (rootDir: string, earcutEntry: string): Promise<void> => {
	const source = await fs.readFile(earcutEntry, 'utf8');
	const esmSource = source
		.replace(/['"]use strict['"];?\s*/, '')
		.replace(/module\.exports\s*=\s*earcut;\s*/, '')
		.replace(/module\.exports\.default\s*=\s*earcut;\s*/, '');
	await fs.writeFile(
		path.join(rootDir, 'earcut-shim.js'),
		`${esmSource}\nexport default earcut;\n`,
		'utf8'
	);
};

const findBrowserExecutable = (explicit?: string): string | undefined => {
	const candidates = [
		explicit,
		process.env.VISUALFRIES_CHROMIUM_PATH,
		process.env.VISUALFRIES_CHROMIUM, // legacy name
		process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
		'/usr/bin/chromium',
		'/usr/bin/chromium-browser',
		'/usr/bin/google-chrome',
		'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
		path.join(
			os.homedir(),
			'.cache/puppeteer/chrome-headless-shell/mac_arm-131.0.6778.204/chrome-headless-shell-mac-arm64/chrome-headless-shell'
		)
	].filter(Boolean) as string[];
	return candidates.find((candidate) => existsSync(candidate));
};

const resolveRenderAudioInput = async (input: {
	scene: Scene;
	audioOverride?: string;
	// The frames of a range render, or null for single frames.
	effectiveRanges: EffectiveRenderRange[] | null;
	// Frames alone are never encoded, so they need no sound.
	framesOnly: boolean;
	tempRoot: string;
}): Promise<{
	audioInput?: string;
	audioMix: LocalRenderResult['audio'];
}> => {
	if (input.audioOverride === 'none' || input.framesOnly) {
		return {
			audioInput: undefined,
			audioMix: { mode: 'none', selectedSources: 0, skippedSources: 0, plannedSources: 0 }
		};
	}
	if (input.audioOverride) {
		return {
			audioInput: resolveAudioInput(input.audioOverride),
			audioMix: { mode: 'override', selectedSources: 1, skippedSources: 0, plannedSources: 1 }
		};
	}
	if (!input.effectiveRanges) {
		const fallback = findPrimaryAudioInput(input.scene);
		return {
			audioInput: fallback,
			audioMix: {
				mode: fallback ? 'primary-fallback' : 'none',
				selectedSources: fallback ? 1 : 0,
				skippedSources: 0,
				plannedSources: fallback ? 1 : 0
			}
		};
	}

	const mixed = await buildLocalMixedAudioTrack({
		scene: input.scene,
		ranges: audioRangesForRenderRanges(input.effectiveRanges),
		workDir: path.join(input.tempRoot, 'audio'),
		renderId: `visualfries-local-${Date.now()}`
	});
	const soundMode = mixed.selectedSources > 0 ? 'mixed' : 'silent';
	return {
		audioInput: mixed.audioPath ?? undefined,
		audioMix: {
			mode: mixed.audioPath ? soundMode : 'none',
			selectedSources: mixed.selectedSources,
			skippedSources: mixed.skippedSources,
			plannedSources: mixed.plannedSources.length,
			path: mixed.audioPath ?? undefined
		}
	};
};

const prepareSceneForRender = async (input: {
	scene: Scene;
	renderPlan: AgentRenderPlan;
	mediaPreparationRange: { fromFrame: number; toFrame: number } | null;
	renderTimes: number[];
	tempRoot: string;
	mediaDiagnostics: boolean;
	mediaTimeoutMs: number | undefined;
	explain: LocalRenderOptions['explain'];
	fps: number;
}): Promise<{
	sceneForRender: Scene;
	deterministicMediaDiagnostics: Array<Record<string, unknown>>;
}> => {
	const payloadPath = path.join(input.tempRoot, 'deterministic-media.json');
	if (input.renderPlan.engine !== 'deterministic-local') {
		await fs.writeFile(payloadPath, 'null\n');
		return { sceneForRender: input.scene, deterministicMediaDiagnostics: [] };
	}
	if (!input.mediaPreparationRange)
		throw new Error('Local deterministic media render requires at least one frame.');
	const deterministicMedia = await prepareLocalDeterministicMedia({
		scene: input.scene,
		workDir: input.tempRoot,
		fromFrame: input.mediaPreparationRange.fromFrame,
		toFrame: input.mediaPreparationRange.toFrame,
		renderTimes: input.renderTimes,
		strict: true,
		diagnostics: input.mediaDiagnostics,
		// The page seeks to each frame it is asked to explain, and draws none there.
		seekTimes: input.explain?.map((request) => request.frame / input.fps),
		extractionTimeoutMs: input.mediaTimeoutMs
	});
	await fs.writeFile(payloadPath, `${JSON.stringify(deterministicMedia.payload, null, 2)}\n`);
	return {
		sceneForRender: deterministicMedia.preparedScene,
		deterministicMediaDiagnostics: deterministicMedia.media.map((media) => ({
			kind: 'predecoded-media',
			componentId: media.componentId,
			type: media.type,
			sourceUrl: media.sourceUrl,
			framesPrepared: media.framesPrepared,
			strategy: deterministicMedia.strategyUsed
		}))
	};
};

// Prefers the source tree when it is present (a checkout) and falls back to the built
// package, so the same renderer runs from both.
const resolveRuntimeEntries = (packageRoot: string, modulePaths?: LocalRenderModulePaths) => {
	const sourceLib = path.join(packageRoot, 'src/lib');
	const packagedLib = path.join(packageRoot, 'dist');
	const libRoot = existsSync(path.join(sourceLib, 'index.ts')) ? sourceLib : packagedLib;
	const runtimeEntry = existsSync(path.join(sourceLib, 'factories/SceneBuilderFactory.ts'))
		? path.join(sourceLib, 'factories/SceneBuilderFactory.ts')
		: path.join(packageRoot, 'dist/factories/SceneBuilderFactory.js');
	const resolveEntry = (moduleName: string, fallbackInPackage: string) =>
		resolveModulePathFromOptionalPaths(
			moduleName,
			'VISUALFRIES_NODE_MODULES',
			modulePaths,
			path.join(packageRoot, fallbackInPackage)
		);
	return {
		libRoot,
		runtimeEntry,
		svelteClientEntry: resolveEntry(
			'svelte/internal/client',
			'node_modules/svelte/src/internal/client/index.js'
		),
		svelteServerEntry: resolveEntry(
			'svelte/internal/server',
			'node_modules/svelte/src/internal/server/index.js'
		),
		earcutEntry: resolveEntry('earcut', 'node_modules/earcut/src/earcut.js')
	};
};

// Starts the dev server that serves the render client. If it fails after it was created,
// it is closed here because the caller never receives it.
const startRenderServer = async (input: {
	tempRoot: string;
	packageRoot: string;
	renderPlan: AgentRenderPlan;
	modulePaths?: LocalRenderModulePaths;
}): Promise<{ server: any; url: string }> => {
	const { createServer } = await importFromOptionalPaths(
		'vite',
		'VISUALFRIES_VITE_MODULES',
		input.modulePaths
	);
	const sveltePluginModule = await importFromOptionalPaths(
		'@sveltejs/vite-plugin-svelte',
		'VISUALFRIES_SVELTE_VITE_MODULES',
		input.modulePaths
	);
	const { libRoot, runtimeEntry, svelteClientEntry, svelteServerEntry, earcutEntry } =
		resolveRuntimeEntries(input.packageRoot, input.modulePaths);
	await writeEarcutShim(input.tempRoot, earcutEntry);
	const resolveAliases = buildResolveAliases({
		runtimeEntry,
		libRoot,
		tempRoot: input.tempRoot,
		svelteClientEntry,
		svelteServerEntry,
		deterministic: input.renderPlan.engine === 'deterministic-local'
	});
	const server = await createServer({
		root: input.tempRoot,
		logLevel: 'error',
		plugins: [sveltePluginModule.svelte()],
		server: { host: '127.0.0.1', port: 0, fs: { allow: [input.tempRoot, input.packageRoot] } },
		resolve: {
			alias: resolveAliases,
			conditions: ['browser', 'svelte']
		},
		optimizeDeps: { exclude: ['visualfries-runtime'], include: ['earcut'] }
	});
	try {
		await server.listen();
		const url = server.resolvedUrls?.local?.[0];
		if (!url) throw new Error('Vite renderer did not expose a local URL.');
		return { server, url };
	} catch (error) {
		await server.close?.();
		throw error;
	}
};

// Launches Chromium and opens a page sized to the scene. A browser that fails to open a
// page is closed here because the caller never receives it.
const launchRenderPage = async (input: {
	modulePaths?: LocalRenderModulePaths;
	chromiumPath?: string;
	width: number;
	height: number;
}): Promise<{ browser: any; page: any }> => {
	const playwright = await importFromOptionalPaths(
		'playwright',
		'VISUALFRIES_PLAYWRIGHT_MODULES',
		input.modulePaths
	);
	const chromium = playwright.chromium ?? playwright.default?.chromium;
	if (!chromium) throw new Error('playwright was found, but chromium is not available.');
	const executablePath = findBrowserExecutable(input.chromiumPath);
	const browser = await chromium.launch({
		headless: true,
		...(executablePath ? { executablePath } : {})
	});
	try {
		const page = await browser.newPage({
			viewport: { width: input.width, height: input.height },
			deviceScaleFactor: 1
		});
		return { browser, page };
	} catch (error) {
		await browser.close?.();
		throw error;
	}
};

const explainFrames = async (
	page: any,
	requests: NonNullable<LocalRenderOptions['explain']>,
	input: { fps: number; frameTimeoutMs: number }
): Promise<Array<Record<string, unknown> | null>> => {
	const explanations: Array<Record<string, unknown> | null> = [];
	for (const request of requests) {
		explanations.push(
			await withPhaseTimeout(
				{ phase: `explain frame ${request.frame}`, timeoutMs: input.frameTimeoutMs },
				() =>
					page.evaluate(
						(payload: any) => (window as any).__VISUALFRIES_RENDER__.explainFrame(payload),
						{ componentId: request.componentId, time: request.frame / input.fps }
					)
			)
		);
	}
	return explanations;
};

// A contiguous request streams its frames through the writer binding; anything else comes
// back frame by frame and is returned for the caller to record.
const renderRequestedFrames = async (
	page: any,
	input: {
		activeRange: { fromFrame: number; toFrame: number } | null;
		effectiveRanges: Array<{ fromFrame: number; toFrame: number }>;
		options: LocalRenderOptions;
		framesDir: string;
		imageFormat: 'png' | 'jpg';
		imageQuality: number;
		frameTimeoutMs: number;
		lastFrameAt: () => number;
	}
): Promise<{ framesSkipped: number; sparseFrames: LocalRenderResult['frames']['items'] }> => {
	if (input.activeRange) {
		const { framesSkipped } = await renderFrameRanges(page, input.effectiveRanges, {
			imageFormat: input.imageFormat,
			imageQuality: input.imageQuality,
			skipDuplicates: input.options.skipDuplicates ?? false,
			frameTimeoutMs: input.frameTimeoutMs,
			lastFrameAt: input.lastFrameAt
		});
		return { framesSkipped, sparseFrames: [] };
	}
	const sparseFrames = await renderSparseFrames(page, {
		frameIndices: input.options.frameIndices,
		fps: input.options.fps,
		framesDir: input.framesDir,
		imageFormat: input.imageFormat,
		imageQuality: input.imageQuality,
		environment: input.options.environment,
		frameTimeoutMs: input.frameTimeoutMs
	});
	return { framesSkipped: 0, sparseFrames };
};

const writeMediaDiagnostics = async (
	filePath: string | null,
	diagnostics: Array<Record<string, unknown>>
): Promise<void> => {
	if (!filePath) return;
	await fs.mkdir(path.dirname(filePath), { recursive: true });
	await fs.writeFile(filePath, `${JSON.stringify(diagnostics, null, 2)}\n`, 'utf8');
};

export async function renderSceneLocally(options: LocalRenderOptions): Promise<LocalRenderResult> {
	// A saved scene may hold a tween the schema now refuses: drop that animation, not the render.
	const parsed = SceneShape.parse(recoverSceneAnimations(options.scene));
	const normalizedImageFormat = normalizeImageFormat(options.imageFormat);
	const imageQuality = normalizeImageQuality(options.imageQuality);
	const tempRoot = await fs.mkdtemp(
		path.join(resolveTmpParent(options.tmpDir), 'visualfries-render-')
	);
	const framesOnly = options.framesOnly ?? false;
	const framesDir = framesOnly ? path.resolve(options.output) : path.join(tempRoot, 'frames');
	await fs.mkdir(framesDir, { recursive: true });

	let server: any;
	let browser: any;
	let activeStreamEncoder: PipeFrameEncoder | undefined;
	try {
		const { activeRange, mediaPreparationRange } = resolveFrameRanges(
			options.frameIndices,
			options.environment
		);
		assertRangeFrameRate(activeRange, options.fps, parsed.settings.fps);
		const effectiveRanges = activeRange
			? resolveEffectiveRenderRanges({
					scene: parsed,
					fromFrame: activeRange.fromFrame,
					toFrame: activeRange.toFrame,
					fps: options.fps
				}).ranges
			: [];
		const renderPlan = options.renderPlan ?? resolveAgentRenderPlan(parsed);
		if (activeRange && effectiveRanges.length === 0) {
			if (!framesOnly) {
				throw new Error('All requested frames are removed by trimZones; no frames to encode.');
			}
			return buildEmptyRangeResult({
				scene: parsed,
				framesDir,
				options,
				engine: renderPlan.engine,
				effectiveRanges
			});
		}
		const { sceneForRender, deterministicMediaDiagnostics } = await prepareSceneForRender({
			scene: parsed,
			renderPlan,
			mediaPreparationRange,
			renderTimes: resolveRenderTimes({
				activeRange,
				effectiveRanges,
				frameIndices: options.frameIndices,
				fps: options.fps,
				sceneFps: parsed.settings.fps
			}),
			tempRoot,
			mediaDiagnostics: options.mediaDiagnostics ?? false,
			mediaTimeoutMs: options.mediaTimeoutMs,
			explain: options.explain,
			fps: options.fps
		});
		await fs.writeFile(
			path.join(tempRoot, 'renderer-options.json'),
			`${JSON.stringify(buildRendererOptions(options), null, 2)}\n`
		);

		await writeRenderClient(tempRoot);
		const packageRoot = options.packageRoot ?? defaultPackageRoot;
		const started = await startRenderServer({
			tempRoot,
			packageRoot,
			renderPlan,
			modulePaths: options.modulePaths
		});
		server = started.server;
		const url = started.url;
		const renderScene = await copyLocalMediaToRenderRoot(sceneForRender, tempRoot, url);
		await fs.writeFile(
			path.join(tempRoot, 'scene.json'),
			`${JSON.stringify(renderScene, null, 2)}\n`
		);
		await fs.writeFile(
			path.join(tempRoot, 'fonts.json'),
			`${JSON.stringify(discoverSceneFonts(renderScene))}\n`
		);

		const launched = await launchRenderPage({
			modulePaths: options.modulePaths,
			chromiumPath: options.chromiumPath,
			width: parsed.settings.width,
			height: parsed.settings.height
		});
		browser = launched.browser;
		const page = launched.page;

		const { audioInput, audioMix } = await resolveRenderAudioInput({
			scene: parsed,
			audioOverride: options.audioOverride,
			effectiveRanges: activeRange ? effectiveRanges : null,
			framesOnly,
			tempRoot
		});
		const outputPath = path.resolve(options.output);
		const useStreamEncode = Boolean(options.streamEncode && !framesOnly);
		if (useStreamEncode && !activeRange)
			throw new Error('streamEncode requires a contiguous frame range.');
		const streamedSilentOutput = audioInput ? path.join(tempRoot, 'silent-stream.mp4') : outputPath;
		activeStreamEncoder = useStreamEncode
			? new PipeFrameEncoder({
					fps: options.fps,
					inputExt: normalizedImageFormat,
					outputPath: streamedSilentOutput,
					crf: options.crf,
					preset: options.preset
				})
			: undefined;
		const streamEncoder = activeStreamEncoder;

		const frameWriter = createFrameWriter({
			rangeBinding: Boolean(activeRange),
			framesDir,
			imageFormat: normalizedImageFormat,
			fps: options.fps,
			streamEncoder
		});
		const frames = frameWriter.frames;
		await page.exposeFunction('__VISUALFRIES_FRAME_WRITER__', frameWriter.write);
		const runtimeErrors: string[] = [];
		attachPageDiagnostics(page, runtimeErrors);
		const frameTimeoutMs = options.frameTimeoutMs ?? DEFAULT_FRAME_TIMEOUT_MS;
		const info = await initRenderPage(page, {
			url,
			timeoutMs: options.initTimeoutMs ?? DEFAULT_INIT_TIMEOUT_MS
		});
		const explanations = await explainFrames(page, options.explain ?? [], {
			fps: options.fps,
			frameTimeoutMs
		});

		const { framesSkipped, sparseFrames } = await renderRequestedFrames(page, {
			activeRange,
			effectiveRanges,
			options,
			framesDir,
			imageFormat: normalizedImageFormat,
			imageQuality,
			frameTimeoutMs,
			lastFrameAt: frameWriter.lastWriteAt
		});
		frames.push(...sparseFrames);
		await withPhaseTimeout({ phase: 'destroy', timeoutMs: frameTimeoutMs }, () =>
			page.evaluate(() => (window as any).__VISUALFRIES_RENDER__.destroy())
		);

		let encoded = false;
		let streamEncodeMs = 0;
		if (!framesOnly) {
			if (streamEncoder) {
				const streamResult = await streamEncoder.finish();
				activeStreamEncoder = undefined;
				streamEncodeMs = streamResult.elapsedMs;
				if (audioInput)
					await muxAudioWithVideo({
						videoPath: streamedSilentOutput,
						audioPath: audioInput,
						outputPath
					});
			} else {
				await encodeFrames({
					framesDir,
					output: outputPath,
					fps: options.fps,
					imageFormat: normalizedImageFormat,
					audioInput
				});
			}
			encoded = true;
		}

		const transport = resolveTransport(Boolean(streamEncoder), activeRange);
		const mediaDiagnostics = options.mediaDiagnostics
			? [
					buildRenderDiagnostic({
						engine: renderPlan.engine,
						frameCount: frames.length,
						requestedFrameCount: options.frameIndices.length,
						effectiveRanges,
						serverRendererMode: options.serverRendererMode,
						transport
					}),
					...deterministicMediaDiagnostics
				]
			: [];
		const mediaDiagnosticsPath = resolveMediaDiagnosticsPath({
			enabled: options.mediaDiagnostics,
			framesOnly,
			output: options.output,
			outputPath
		});
		await writeMediaDiagnostics(mediaDiagnosticsPath, mediaDiagnostics);

		return {
			ok: true,
			scene: info,
			frames: {
				count: frames.length,
				dir: framesDir,
				items: frames,
				transport,
				skippedDuplicates: framesSkipped
			},
			output: outputPath,
			encoded,
			encoding: streamEncoder
				? { mode: 'image2pipe', elapsedMs: streamEncodeMs, audioMuxed: Boolean(audioInput) }
				: { mode: framesOnly ? 'none' : 'frame-sequence' },
			audio: audioMix,
			mediaDiagnosticsPath,
			mediaDiagnostics,
			runtimeErrors: [...new Set(runtimeErrors)],
			...(options.explain ? { explanations } : {})
		};
	} finally {
		activeStreamEncoder?.abort();
		await browser?.close?.();
		await server?.close?.();
		if (!options.keepFrames) await fs.rm(tempRoot, { recursive: true, force: true });
	}
}
