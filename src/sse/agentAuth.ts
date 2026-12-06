/** Whether the server refused this page, from a requestJson error, because only its own machine may reach agents. */
export const isLocalOnlyRefusal = (error: unknown): boolean => (error as { code?: string } | undefined)?.code === 'LOCAL_ONLY';
