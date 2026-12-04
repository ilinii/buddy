// Adapted from ObsidianUI GlassSearchBar, Copyright (c) 2026 ObsidianUI.
// MIT license: docs/licenses/ObsidianUI-MIT.txt.
// Source: https://github.com/Atharvsinh-codez/ObsidianUI/blob/e3c063512313b6a1483068c1547b207950f32489/src/components/landing/glass-search-bar.tsx
import { Search } from 'lucide-react';

export function GlassMeetingSearch({value,onChange}:{value:string;onChange(value:string):void}) {
  // Keep the upstream glass shell and solid input core. Buddy owns the query and
  // renders its real meeting results below, so this is not an autocomplete.
  return <div data-slot="component-search" className="conversation-search air-glass-search">
    <div data-slot="search-core" className="air-search-core">
      <Search size={15} aria-hidden="true"/>
      <label className="sr-only" htmlFor="meeting-search">Search meetings</label>
      <input id="meeting-search" placeholder="Search meetings" value={value} onChange={event=>onChange(event.target.value)}/>
    </div>
  </div>;
}
