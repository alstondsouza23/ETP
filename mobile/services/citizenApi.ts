/**
 * Citizen endpoints of the Abhedya backend. All calls need a logged-in citizen
 * (apiClient attaches the JWT and refreshes it on 401).
 */
import { apiClient } from './api';
import type {
  CitizenAlert,
  FamilyLink,
  LatLng,
  LinkedPerson,
  MeStatus,
  PublicShelter,
  SafeResponse,
  SosRequest,
  SosResponse,
} from '@/types/citizen';

function latLngBody(loc?: LatLng | null) {
  return loc ? { lat: loc.lat, lng: loc.lng, ...(loc.accuracy != null ? { accuracy: loc.accuracy } : {}) } : undefined;
}

export const citizenApi = {
  async getStatus(): Promise<MeStatus> {
    const data = await apiClient<MeStatus & { success: boolean }>('/api/me/status');
    return {
      linked: Boolean(data.linked),
      person: data.person ?? null,
      household: data.household ?? [],
      incident: data.incident ?? null,
      openSos: data.openSos ?? [],
      shelters: data.shelters ?? [],
      zones: data.zones ?? [],
    };
  },

  async getAlerts(): Promise<CitizenAlert[]> {
    const data = await apiClient<{ alerts: CitizenAlert[] }>('/api/me/alerts');
    return data.alerts ?? [];
  },

  /** "I'm Safe" for me or a member of my household. 409 when the state machine forbids it. */
  async markSafe(personId: string, location?: LatLng | null): Promise<SafeResponse> {
    return apiClient<SafeResponse>(`/api/persons/${personId}/safe`, {
      method: 'POST',
      body: JSON.stringify({ location: latLngBody(location) }),
    });
  },

  /** GPS heartbeat (self only). */
  async sendLocation(personId: string, location: LatLng): Promise<{ state: string; recordedAt: string }> {
    return apiClient(`/api/persons/${personId}/location`, {
      method: 'POST',
      body: JSON.stringify(latLngBody(location)),
    });
  },

  /** Idempotent: re-sending the same clientUuid returns the stored report with replay: true. */
  async sendSos(req: SosRequest): Promise<SosResponse> {
    return apiClient<SosResponse>('/api/sos', {
      method: 'POST',
      body: JSON.stringify({ ...req, location: latLngBody(req.location) }),
    });
  },

  async getLinkedFamily(): Promise<LinkedPerson[]> {
    const data = await apiClient<{ people: LinkedPerson[] }>('/api/family/linked');
    return data.people ?? [];
  },

  async getFamilyLinks(): Promise<FamilyLink[]> {
    const data = await apiClient<{ links: FamilyLink[] }>('/api/family/links');
    return data.links ?? [];
  },

  async addFamilyLink(input: {
    personId?: string;
    relativePhone: string;
    relation?: string;
  }): Promise<{ link: FamilyLink; message: string }> {
    return apiClient('/api/family/links', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  async removeFamilyLink(id: string): Promise<void> {
    await apiClient(`/api/family/links/${id}`, { method: 'DELETE' });
  },

  async getPublicShelters(): Promise<PublicShelter[]> {
    const data = await apiClient<{ shelters: PublicShelter[] }>('/api/shelters/public');
    return data.shelters ?? [];
  },
};
