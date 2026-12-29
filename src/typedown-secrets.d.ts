declare module 'typedown-secrets' {
  export interface KeyringModule {
    backend(): string
    get(service: string, account: string): string | null
    set(service: string, account: string, secret: string): void
    remove(service: string, account: string): boolean
    seal(path: string, hex: string): void
  }
  export const Keyring: KeyringModule
}
