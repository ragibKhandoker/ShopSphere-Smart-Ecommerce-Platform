// Smart search: products found by what a query means (docs/SEMANTIC_SEARCH.md). The AI work happens on the server;
// the browser never sees an API key or an embedding.
import type { SemanticSearchQuery, SemanticSearchResponse, SemanticSearchStatusResponse, SemanticSuggestionsResponse } from '@shopsphere/shared';
import { request, toQuery } from './client.ts';

export const semanticSearchApi = {
  search: (query: SemanticSearchQuery, signal?: AbortSignal) =>
    request<SemanticSearchResponse>(`/products/semantic-search${toQuery({ ...query, hints: query.hints === false ? 'false' : undefined })}`, { signal }),
  suggestions: (q: string, signal?: AbortSignal) => request<SemanticSuggestionsResponse>(`/products/semantic-search/suggestions${toQuery({ q })}`, { signal }),
  status: () => request<SemanticSearchStatusResponse>('/products/semantic-search/status'),
};
