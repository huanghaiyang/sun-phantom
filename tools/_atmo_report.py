import json

d = json.load(open('public/data/atmospheres.json', encoding='utf-8'))
b = d['bodies']
print('bodies', len(b))
def fmt(v):
    return ' '.join('%.2f' % x for x in v)
for k in ['earth', 'venus', 'mars', 'jupiter', 'titan', 'neptune', 'lavaWorld', 'sun']:
    e = b[k]
    print('%-12s sky %s | hor %s | sun %s | bR %s | bM %s | tauR %.3f H %.1f' % (
        k, fmt(e['skyRGB']), fmt(e['horizonRGB']), fmt(e['sunsetRGB']),
        fmt(e['betaR']), fmt(e['betaM']), e['tauR550'], e['scaleHeightKm']))