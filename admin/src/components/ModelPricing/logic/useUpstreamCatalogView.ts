import { useState } from 'react'
import type { UpstreamCatalog } from '../../../api/modelPricing'
import { referenceSourceLink, referenceTimeLabel } from '../../../utils/priceReferences'
import { upstreamOfferView } from './upstreamOfferView'

const pageSize = 20
export function useUpstreamCatalogView(catalog: UpstreamCatalog | null) {
 const [search,setSearch]=useState(''),[selectedGroup,setGroup]=useState('*'),[page,setPage]=useState(1)
 const models=catalog?.models??[]
 const groups=[...new Set(models.flatMap(model=>model.offers.map(offer=>offer.group).filter((value):value is string=>!!value)))].sort()
 const group=groups.includes(selectedGroup)?selectedGroup:'*'
 const query=search.trim().toLocaleLowerCase()
 const matching=models.filter(model=>(!query||`${model.model} ${model.name}`.toLocaleLowerCase().includes(query))&&(group==='*'||model.offers.some(offer=>offer.group===group)))
 const pages=Math.max(1,Math.ceil(matching.length/pageSize)),currentPage=Math.min(page,pages)
 const rows=matching.slice((currentPage-1)*pageSize,currentPage*pageSize).map(model=>({...model,sourceLink:referenceSourceLink(model.sourceUrl),offers:model.offers.filter(offer=>group==='*'||offer.group===group).map(upstreamOfferView)}))
 return {rows,total:models.length,matched:matching.length,groups,search,group,page:currentPage,pages,status:catalog?.status,message:catalog?.message,sourceLink:referenceSourceLink(catalog?.sourceUrl),fetchedLabel:referenceTimeLabel(catalog?.fetchedAt),
  changeSearch:(value:string)=>{setSearch(value);setPage(1)},changeGroup:(value:string)=>{setGroup(value);setPage(1)},previous:()=>setPage(Math.max(1,currentPage-1)),next:()=>setPage(Math.min(pages,currentPage+1)),reset:()=>{setSearch('');setGroup('*');setPage(1)}}
}
export type UpstreamCatalogView = ReturnType<typeof useUpstreamCatalogView>
