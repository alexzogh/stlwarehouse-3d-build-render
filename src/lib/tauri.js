// Thin wrappers around the Tauri invoke API.
import { invoke } from '@tauri-apps/api/core';

export function getCliArgs() {
  return invoke('get_cli_args');
}

export function takeOpenProjects() {
  return invoke('take_open_projects');
}

export function confirmProjectReplace(name) {
  return invoke('confirm_project_replace', { name });
}

export function logFromFrontend(message) {
  return invoke('log_from_frontend', { message }).catch(() => {});
}

// Append a diagnostic line to the per-app diag file (release builds have no
// console, so this is how frontend diagnostics reach us).
export function saveDiag(line) {
  return invoke('save_diag', { line }).catch(() => {});
}

export function openUrl(url) {
  return invoke('open_url', { url });
}

export function listPresets() {
  return invoke('list_presets');
}

export function loadPreset(name) {
  return invoke('load_preset', { name });
}

export function savePreset(name, data) {
  return invoke('save_preset', { name, data });
}

export function deletePreset(name) {
  return invoke('delete_preset', { name });
}

export function renamePreset(oldName, newName) {
  return invoke('rename_preset', { oldName, newName });
}

export function listModelsInFolder(folder) {
  return invoke('list_models_in_folder', { folder });
}

export async function readModelBytes(path) {
  return new Uint8Array(await invoke('read_model_bytes', { path }));
}

export function readModelFile(path) {
  return invoke('read_model_file', { path });
}

// Only the small UTF-8 destination descriptor is encoded into the header.
export function writeOutput(destination, bytes) {
  const metadata = uint8ArrayToBase64(new TextEncoder().encode(JSON.stringify(destination)));
  return invoke('write_output', bytes, { headers: { 'x-studio-output': metadata } });
}

export function saveOutputFile(name, bytes) {
  return writeOutput({kind:'Dialog',name}, bytes);
}

export function saveBatchOutput(folder, name, bytes) {
  return writeOutput({kind:'Batch',folder,name}, bytes);
}

export function pickFolder() {
  return invoke('pick_folder');
}

export function pickModelFile() {
  return invoke('pick_model_file');
}

export function pickImageFile() {
  return invoke('pick_image_file');
}

// --- Project files (.swh) + autosave ---

export function pickProjectFile() {
  return invoke('pick_project_file');
}

export function saveAutosave(bytes) {
  return invoke('checkpoint_bytes', bytes);
}

export async function loadAutosave(previous = false) {
  return new Uint8Array(await invoke('recovery_bytes', { previous }));
}

export function hasAutosave() {
  return invoke('has_autosave');
}

export function clearAutosave() {
  return invoke('clear_autosave');
}

// Decode a base64 string into a Uint8Array.
export function base64ToUint8Array(base64) {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

// Encode a Uint8Array/ArrayBuffer into a base64 string.
export function uint8ArrayToBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, chunk);
  }
  return btoa(binary);
}