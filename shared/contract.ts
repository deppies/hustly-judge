import data from '../mock-data.json' with { type: 'json' };

export type SupplementalSourceId = 'videoTranscript' | 'prototypeText';
export type SupplementalSources = Partial<Record<SupplementalSourceId, string>>;
export type AssessmentCitation = { page: number; quote: string } | { source: SupplementalSourceId; quote: string };

type Criterion = {
  id: string;
  name: string;
  description: string;
  weight: number;
  levels: Record<'1' | '3' | '5', string>;
  inferred: boolean;
  source?: { page?: number; quote: string };
};

type Fixture = {
  name: string;
  kind: string;
  path: string;
  pages: { page: number; text: string }[];
  teamId?: string;
  videoSeconds?: number;
  prototypeUrl?: string;
  videoUrl?: string;
  sampleEvidence?: (string | null)[];
};

export const fixturesContract: {
  competition: { id: string; name: string; deadline: string };
  criteria: Criterion[];
  teams: { id: string; name: string; project: string }[];
  fixtures: Record<string, Fixture>;
} = data;
