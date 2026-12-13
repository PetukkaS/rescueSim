export type Workspace = 'coverage' | 'disaster' | 'search' | 'operations' | 'planning' | 'multimodal' | 'gallery'
export type DisasterView = 'evacuation' | 'missions'
export const WORKSPACES: [Workspace, string, string][] = [
  ['coverage', 'Coverage', 'Single hypothetical missions to every cell'],
  ['disaster', 'Disaster response', 'Mass rescue with a finite fleet'],
  ['search', 'Search & rescue', 'Probabilistic search for missing targets'],
  ['operations', 'Regional operations', 'Continuous demand over days or weeks'],
  ['planning', 'Planning', 'Base placement and fleet optimization'],
  ['multimodal', 'Multimodal', 'Helicopters, vessels and ground transport in chains'],
  ['gallery', 'Gallery', 'Flagship scenarios and case studies'],
]
