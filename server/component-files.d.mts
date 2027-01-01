export const legacyDir: string, packageDir: string;
export function packageIds(directory?: string): string[];
export function nativeFiles(directory?: string, packages?: string): Map<string, string>;
export function nativePath(id: string): string | undefined;
export function nativeRelativePath(id: string): string;
export function nativeDeclarations(): Record<string, unknown>;
