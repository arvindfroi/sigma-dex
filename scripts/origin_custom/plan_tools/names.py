import sys,json
sys.path.insert(0,'/Users/arvind/origin-en/work/tools')
import msgtool
cm=msgtool.Charmap.load(['/Users/arvind/origin-en/work/tools/charmap_en.tsv'])
narc=msgtool.Narc.parse(open('/Users/arvind/sigma-origin/rc8/x_rc8/files/a/0/2/7','rb').read())
print(len(narc.files))
out={}
for b in (711,712,738,739,5):
    seed,strings,tr=msgtool.decrypt_bank(narc.files[b])
    out[b]=[msgtool.decode_units(s,cm) for s in strings]
    print(b,len(strings))
json.dump(out,open('banks.json','w'))
