import sys,struct
from capstone import *
ov=open('/Users/arvind/sigma-origin/rc8/x_rc8/arm9_overlays/ov014.bin','rb').read()
B=0x022007E0
md=Cs(CS_ARCH_ARM,CS_MODE_THUMB); md.detail=False
def dis(a,n=160,stop_pop=True):
    a&=~1
    code=ov[a-B:a-B+n*2]
    seen_ret=0
    out=[]
    for i in md.disasm(code,a):
        s=f"{i.address:08x}: {i.mnemonic} {i.op_str}"
        if i.mnemonic=='ldr' and 'pc,' in i.op_str:
            imm=int(i.op_str.split('#')[1].strip(']'),0)
            la=((i.address+4)&~3)+imm
            v=struct.unpack_from('<I',ov,la-B)[0]
            s+=f"   ; =0x{v:x}"
        out.append(s)
        if i.mnemonic=='pop' and 'pc' in i.op_str or (i.mnemonic=='bx' and i.op_str=='lr'):
            seen_ret+=1
            if seen_ret>=1 and stop_pop: break
    print('\n'.join(out))
for x in sys.argv[1:]:
    print('---',x); dis(int(x,16),200)
