import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';

const execFileAsync = promisify(execFile);

const JXA_ICON_SCRIPT = `
ObjC.import("AppKit");
ObjC.import("Foundation");
function run(argv) {
  var appPath = argv[0];
  var size = parseInt(argv[1] || "192", 10) || 192;
  var img = $.NSWorkspace.sharedWorkspace.iconForFile(appPath);
  if (!img || !img.isValid) return "";
  var rep = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(
    null, size, size, 8, 4, true, false, $.NSCalibratedRGBColorSpace, 0, 0
  );
  if (!rep) return "";
  $.NSGraphicsContext.saveGraphicsState;
  var ctx = $.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep);
  if (!ctx) {
    $.NSGraphicsContext.restoreGraphicsState;
    return "";
  }
  $.NSGraphicsContext.setCurrentContext(ctx);
  img.drawInRectFromRectOperationFraction(
    $.NSMakeRect(0, 0, size, size),
    $.NSZeroRect,
    $.NSCompositingOperationSourceOver,
    1.0
  );
  $.NSGraphicsContext.restoreGraphicsState;
  var data = rep.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $({}));
  if (!data) return "";
  return ObjC.unwrap(data.base64EncodedStringWithOptions(0));
}
`.trim();

/**
 * Extracts a macOS application or bundle icon out-of-process via JXA NSWorkspace
 * to avoid Electron 32's native app.getFileIcon ThreadPool CHECK crash on macOS.
 * @param {string} appPath
 * @param {{ size?: number, timeoutMs?: number }} [options]
 * @returns {Promise<string>} Base64 PNG data URL or '' on failure
 */
export async function extractMacAppIcon(appPath, { size = 192, timeoutMs = 5000 } = {}) {
  if (process.platform !== 'darwin') return '';
  if (!appPath || typeof appPath !== 'string') return '';

  const normalized = appPath.trim().replace(/\/+$/, '');
  if (!normalized || !fs.existsSync(normalized)) return '';

  try {
    const safeSize = Math.max(32, Math.min(512, Math.round(Number(size) || 192)));
    const { stdout } = await execFileAsync(
      '/usr/bin/osascript',
      ['-l', 'JavaScript', '-e', JXA_ICON_SCRIPT, normalized, String(safeSize)],
      {
        timeout: timeoutMs,
        maxBuffer: 4 * 1024 * 1024
      }
    );
    const b64 = String(stdout || '').trim();
    if (!b64 || !b64.startsWith('iVBORw0KGgo')) {
      return '';
    }
    return `data:image/png;base64,${b64}`;
  } catch {
    return '';
  }
}
