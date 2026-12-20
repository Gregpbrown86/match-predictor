// Every competition the app covers. Adding a European football league needs only
// an entry here: its football-data.co.uk code, its ESPN code and its club names.

// results-file name: [ESPN name, name shown in the app, other names used in headlines]
const ITALY = {
  Atalanta: ['Atalanta', 'Atalanta'], Benevento: ['Benevento', 'Benevento'], Bologna: ['Bologna', 'Bologna'], Brescia: ['Brescia', 'Brescia'],
  Cagliari: ['Cagliari', 'Cagliari'], Como: ['Como', 'Como'], Cremonese: ['Cremonese', 'Cremonese'], Crotone: ['Crotone', 'Crotone'],
  Empoli: ['Empoli', 'Empoli'], Fiorentina: ['Fiorentina', 'Fiorentina'], Frosinone: ['Frosinone', 'Frosinone'], Genoa: ['Genoa', 'Genoa'],
  Inter: ['Internazionale', 'Inter Milan', 'Internazionale', 'Inter'], Juventus: ['Juventus', 'Juventus', 'Juve'], Lazio: ['Lazio', 'Lazio'],
  Lecce: ['Lecce', 'Lecce'], Milan: ['AC Milan', 'AC Milan'], Monza: ['Monza', 'Monza'], Napoli: ['Napoli', 'Napoli'], Parma: ['Parma', 'Parma'],
  Pisa: ['Pisa', 'Pisa'], Roma: ['AS Roma', 'Roma'], Salernitana: ['Salernitana', 'Salernitana'], Sampdoria: ['Sampdoria', 'Sampdoria'],
  Sassuolo: ['Sassuolo', 'Sassuolo'], Spal: ['SPAL', 'SPAL'], Spezia: ['Spezia', 'Spezia'], Torino: ['Torino', 'Torino'],
  Udinese: ['Udinese', 'Udinese'], Venezia: ['Venezia', 'Venezia'], Verona: ['Hellas Verona', 'Verona', 'Hellas Verona'],
};
const SPAIN = {
  Alaves: ['Alavés', 'Alavés'], Almeria: ['Almería', 'Almería'], 'Ath Bilbao': ['Athletic Club', 'Athletic Bilbao', 'Athletic Club'],
  'Ath Madrid': ['Atlético Madrid', 'Atlético Madrid', 'Atletico'], Barcelona: ['Barcelona', 'Barcelona', 'Barca'], Betis: ['Real Betis', 'Real Betis', 'Betis'],
  Cadiz: ['Cádiz', 'Cádiz'], Celta: ['Celta Vigo', 'Celta Vigo', 'Celta'], Eibar: ['Eibar', 'Eibar'], Elche: ['Elche', 'Elche'],
  Espanol: ['Espanyol', 'Espanyol'], Getafe: ['Getafe', 'Getafe'], Girona: ['Girona', 'Girona'], Granada: ['Granada', 'Granada'],
  Huesca: ['Huesca', 'Huesca'], 'La Coruna': ['Deportivo', 'Deportivo La Coruña', 'Deportivo'], 'Las Palmas': ['Las Palmas', 'Las Palmas'],
  Leganes: ['Leganés', 'Leganés'], Levante: ['Levante', 'Levante'], Malaga: ['Málaga', 'Málaga'], Mallorca: ['Mallorca', 'Mallorca'],
  Osasuna: ['Osasuna', 'Osasuna'], Oviedo: ['Real Oviedo', 'Real Oviedo', 'Oviedo'], 'Real Madrid': ['Real Madrid', 'Real Madrid'],
  Santander: ['Racing Santander', 'Racing Santander'], Sevilla: ['Sevilla', 'Sevilla'], Sociedad: ['Real Sociedad', 'Real Sociedad'],
  Valencia: ['Valencia', 'Valencia'], Valladolid: ['Real Valladolid', 'Real Valladolid', 'Valladolid'], Vallecano: ['Rayo Vallecano', 'Rayo Vallecano', 'Rayo'],
  Villarreal: ['Villarreal', 'Villarreal'],
};
const GERMANY = {
  Augsburg: ['FC Augsburg', 'Augsburg'], 'Bayern Munich': ['Bayern Munich', 'Bayern Munich', 'Bayern'], Bielefeld: ['Arminia Bielefeld', 'Arminia Bielefeld'],
  Bochum: ['VfL Bochum', 'Bochum'], Darmstadt: ['SV Darmstadt 98', 'Darmstadt'], Dortmund: ['Borussia Dortmund', 'Borussia Dortmund', 'Dortmund', 'BVB'],
  'Ein Frankfurt': ['Eintracht Frankfurt', 'Eintracht Frankfurt', 'Frankfurt'], Elversberg: ['SV Elversberg', 'Elversberg'], 'FC Koln': ['FC Cologne', 'Cologne', 'Koln'],
  'Fortuna Dusseldorf': ['Fortuna Düsseldorf', 'Fortuna Düsseldorf'], Freiburg: ['SC Freiburg', 'Freiburg'], 'Greuther Furth': ['SpVgg Greuther Fürth','Greuther Fürth'],
  Hamburg: ['Hamburg SV', 'Hamburg', 'HSV'], Heidenheim: ['1. FC Heidenheim 1846', 'Heidenheim'], Hertha: ['Hertha Berlin', 'Hertha Berlin'],
  Hoffenheim: ['TSG Hoffenheim', 'Hoffenheim'], 'Holstein Kiel': ['Holstein Kiel', 'Holstein Kiel'], Leverkusen: ['Bayer Leverkusen', 'Bayer Leverkusen', 'Leverkusen'],
  "M'gladbach": ['Borussia Mönchengladbach', 'Mönchengladbach', 'Gladbach'], Mainz: ['Mainz', 'Mainz'], Paderborn: ['SC Paderborn 07', 'Paderborn'],
  'RB Leipzig': ['RB Leipzig', 'RB Leipzig', 'Leipzig'], 'Schalke 04': ['Schalke 04', 'Schalke'], 'St Pauli': ['St. Pauli', 'St. Pauli', 'St Pauli'],
  Stuttgart: ['VfB Stuttgart', 'Stuttgart'], 'Union Berlin': ['1. FC Union Berlin', 'Union Berlin'], 'Werder Bremen': ['Werder Bremen', 'Werder Bremen', 'Bremen'],
  Wolfsburg: ['VfL Wolfsburg', 'Wolfsburg'],
};

export const LEAGUES = [
  { id: 'epl', name: 'Premier League', sport: 'soccer', div: 'E0', roundName: 'Gameweek', officialInjuries: true,
    feeds: [['news-bbc.xml', 'https://feeds.bbci.co.uk/sport/football/premier-league/rss.xml', 'BBC Sport'], ['news-sky.xml', 'https://www.skysports.com/rss/11661', 'Sky Sports']] },
  { id: 'seriea', name: 'Serie A', sport: 'soccer', div: 'I1', espn: 'soccer/ita.1', clubs: ITALY, feeds: [], perSearch: 2 },
  { id: 'laliga', name: 'La Liga', sport: 'soccer', div: 'SP1', espn: 'soccer/esp.1', clubs: SPAIN, feeds: [], perSearch: 2 },
  { id: 'bundesliga', name: 'Bundesliga', sport: 'soccer', div: 'D1', espn: 'soccer/ger.1', clubs: GERMANY, feeds: [], perSearch: 2 },
  { id: 'nba', name: 'NBA', sport: 'nba', espn: 'basketball/nba', twoWay: true, officialInjuries: true,
    perSearch: 5, feeds: [['news-espn-nba.xml', 'https://www.espn.com/espn/rss/nba/news', 'ESPN']] },
  { id: 'nfl', name: 'NFL', sport: 'nfl', espn: 'football/nfl', twoWay: true, officialInjuries: true, roundName: 'Week',
    perSearch: 5, feeds: [['news-espn-nfl.xml', 'https://www.espn.com/espn/rss/nfl/news', 'ESPN']] },
];
export const leagueById = (id) => LEAGUES.find((l) => l.id === id);

const lookups = new Map();
// Turns a results-file or ESPN club name into the name shown in the app.
export function clubName(league, raw) {
  if (!lookups.has(league.id)) {
    lookups.set(league.id, new Map(Object.entries(league.clubs).flatMap(([file, [espn, shown]]) => [[file, shown], [espn, shown]])));
  }
  return lookups.get(league.id).get(raw) ?? raw;
}

// nflverse code -> team. Includes the codes of teams that have since moved.
export const NFL_TEAMS = {
  ARI: 'Arizona Cardinals', ATL: 'Atlanta Falcons', BAL: 'Baltimore Ravens', BUF: 'Buffalo Bills', CAR: 'Carolina Panthers', CHI: 'Chicago Bears',
  CIN: 'Cincinnati Bengals', CLE: 'Cleveland Browns', DAL: 'Dallas Cowboys', DEN: 'Denver Broncos', DET: 'Detroit Lions', GB: 'Green Bay Packers',
  HOU: 'Houston Texans', IND: 'Indianapolis Colts', JAX: 'Jacksonville Jaguars', KC: 'Kansas City Chiefs', LV: 'Las Vegas Raiders', OAK: 'Las Vegas Raiders',
  LAC: 'Los Angeles Chargers', SD: 'Los Angeles Chargers', LA: 'Los Angeles Rams', STL: 'Los Angeles Rams', MIA: 'Miami Dolphins', MIN: 'Minnesota Vikings',
  NE: 'New England Patriots', NO: 'New Orleans Saints', NYG: 'New York Giants', NYJ: 'New York Jets', PHI: 'Philadelphia Eagles', PIT: 'Pittsburgh Steelers',
  SEA: 'Seattle Seahawks', SF: 'San Francisco 49ers', TB: 'Tampa Bay Buccaneers', TEN: 'Tennessee Titans', WAS: 'Washington Commanders',
};
const NBA_TEAMS = ['Atlanta Hawks', 'Boston Celtics', 'Brooklyn Nets', 'Charlotte Hornets', 'Chicago Bulls', 'Cleveland Cavaliers', 'Dallas Mavericks', 'Denver Nuggets',
  'Detroit Pistons', 'Golden State Warriors', 'Houston Rockets', 'Indiana Pacers', 'LA Clippers', 'Los Angeles Lakers', 'Memphis Grizzlies', 'Miami Heat', 'Milwaukee Bucks',
  'Minnesota Timberwolves', 'New Orleans Pelicans', 'New York Knicks', 'Oklahoma City Thunder', 'Orlando Magic', 'Philadelphia 76ers', 'Phoenix Suns', 'Portland Trail Blazers',
  'Sacramento Kings', 'San Antonio Spurs', 'Toronto Raptors', 'Utah Jazz', 'Washington Wizards'];

// Names to look for in headlines. US teams are also found by nickname ("Celtics").
export const HEADLINE_NAMES = Object.fromEntries([
  ...[ITALY, SPAIN, GERMANY].flatMap((t) => Object.values(t)).map(([, shown, ...more]) => [shown, [...new Set([shown, ...more])]]),
  ...[...NBA_TEAMS, ...Object.values(NFL_TEAMS)].map((t) => [t, [t, t.split(' ').at(-1)]]),
]);
