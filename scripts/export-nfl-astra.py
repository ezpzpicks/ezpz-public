"""Build immutable inference assets only. Supply original ZIP and Sunday ESPN scoreboard JSON."""
import csv, hashlib, io, json, pathlib, sys, zipfile
from datetime import date, datetime
from zoneinfo import ZoneInfo
from statistics import mean

root = pathlib.Path(__file__).resolve().parents[1]
def sha(blob): return hashlib.sha256(blob).hexdigest()
def write(name, data):
    raw = (json.dumps(data, allow_nan=False, separators=(",", ":"))+"\n").encode()
    print(name, sha(raw))
    (root/name).write_bytes(raw)

path, scoreboard, schedule_csv = map(pathlib.Path, sys.argv[1:])
package = sha(path.read_bytes())
assert package == 'b0a5e4cb32173706a309468102bbccef45926d4a74b4b96d369fcfd54c86d51b'
z = zipfile.ZipFile(path)
for line in z.read("SHA256SUMS").decode().splitlines():
    checksum, filename = line.split("  ")
    assert sha(z.read(filename)) == checksum
def records(name): return list(csv.DictReader(io.StringIO(z.read(name).decode())))
def fit(name): return json.loads(z.read('out/'+name+'.json'))

spec = {'package':package}
for m in 'st':
    f, prior = fit('fixed_'+m), fit('long_fit_'+m)
    assert all(r['n']==544 for r in f['team'].values()) and f['flow']['support']['n']==101
    spec[m] = dict(long=prior['models'][f['longname']],team=list(f['team'].values()),scale=f['scale'],push=f['push'])
spec['t']['support'] = fit('fixed_t')['flow']['support']
write('data/nfl-astra-v1.json',spec)

# Only the active spread prior consumes lags. The total prior consumes none.
q = [r for r in records('in/q.csv') if int(r['week']) < 14]
assert len(q)==193 and max(r['gameday'] for r in q)=='2026-12-07'
def prev(team):
    games=sorted([r for r in q if team in (r['home'], r['away'])], key=lambda r:r['gameday'])
    assert len(games) in (12,13)
    return games[-8:]
def form(h,a):
    out={}
    for span in (3,8):
        for club,d in ((h,1),(a,-1)):
            vals=[]
            for r in prev(club)[-span:]:
                side=1 if r['home']==club else -1
                margin,mm=float(r['actual_margin'])*side,float(r['mm'])*side
                err=margin-mm
                vals.append((margin,err,(err>0)-(err<0),mm,abs(err)))
            for k,col in zip(['margin','cover','ats','line','abs_margin'],zip(*vals)):
                name=k+str(span)
                out[name]=out.get(name,0.)+mean(col)*(.5 if k=='abs_margin' else d)
    return out

day='2026-12-13'
schedule=json.loads(scoreboard.read_bytes())
assert schedule['week']['number']==14
assert sha(schedule_csv.read_bytes())=="881d5134254c608633fbaae4753374b86a9b95b0e1cccb2c452f2fb9b5421f6f"
fixtures={r['espn']:r for r in csv.DictReader(schedule_csv.open()) if r['gameday']==day}
def club(v):return {'WSH':'WAS','LAR':'LA'}.get(v,v)
games=[]
for ev in sorted(schedule['events'],key=lambda g:g['id']):
    assert ev['season']['year']==2026 and ev['week']['number']==14 and ev['season']['type']==2
    c,=ev['competitions']
    assert c['id']==ev['id'] and c['timeValid'] and c['date']==ev['date']
    assert datetime.fromisoformat(c['date']).astimezone(ZoneInfo('America/New_York')).date().isoformat()==day
    teams={r['homeAway']:club(r['team']['abbreviation']) for r in c['competitors']}
    h,a=teams['home'],teams['away']
    def days(t):return (date.fromisoformat(day)-date.fromisoformat(prev(t)[-1]['gameday'])).days
    row=fixtures[ev['id']]
    assert (row['home_team'],row['away_team'])==(h,a) and int(row['away_rest'])==days(a) and int(row['home_rest'])==days(h)
    assert (row['location']=='Neutral') == c['neutralSite']
    games.append(dict(id=ev['id'],home=h,away=a,tip=c['date'],neutral=int(c['neutralSite']),
                      div=int(row['div_game']),home_rest=days(h),away_rest=days(a),lag=form(h,a)))
assert len(games)==13 and len({g[k] for g in games for k in ('home','away')})==26
write('data/nfl-astra-week14.json',dict(date=day,week=14,season=2026,cutoff='2026-12-10',priorThrough='2026-12-07',
      qSha256=sha(z.read('in/q.csv')),games=games))

examples=[]
for r,e in zip(records('out/pregame_example.csv'),records('out/scored_example.csv'),strict=True):
    assert r['game_id']==e['game_id']
    fields='mm t week home_rest away_rest div neutral rest busy bs be re s_rate t_rate s_pass t_pass s_run t_run s_pace t_pace t_move t_adj t_raw o_money o_tickets'.split()
    f={k:float(r[k]) for k in fields+list(games[0]['lag'])}
    expected=[]
    for k in ['spread','total']:
        expected.append([e[k+'_side'],float(e[k+'_line']),float(e[k+'_edge']),float(e[k+'_p_if_decided']),float(e[k+'_push']),e[k+'_flag']=='True'])
    examples.append([r['game_id'],f,expected])
write('tests/fixtures/nfl-astra-parity.json',examples)
