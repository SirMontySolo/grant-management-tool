/* Place names for reporting.
   A leadership report that says "CA $1.38M / ES $324k" asks the reader to know
   that one is a state and the other a country — and to guess whether CA means
   California or Canada. Country names come from ICU; the US states are a short
   stable list worth keeping by hand. An unknown code falls back to itself
   rather than disappearing. */

const STATES = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California',
  CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia',
  FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois',
  IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana',
  ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan',
  MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana',
  NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey',
  NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota',
  OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania',
  RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee',
  TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington',
  WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
  PR: 'Puerto Rico', VI: 'U.S. Virgin Islands', GU: 'Guam', AS: 'American Samoa',
};

let regions = null;
try {
  regions = new Intl.DisplayNames(['en'], { type: 'region' });
} catch {
  regions = null;
}

export const stateName = (code) => STATES[code] ?? code ?? '';

export function countryName(code) {
  if (!code) return '';
  if (code === 'US') return 'United States';
  try {
    return regions?.of(code) ?? code;
  } catch {
    return code;
  }
}

/* How a grant's location should read in a report. US work is named by state,
   because "United States" is not a useful bucket when most of the giving is
   domestic; everything else is named by country. */
export function placeLabel(country, state) {
  if (country === 'US') return state ? stateName(state) : 'United States — unspecified';
  return countryName(country);
}
