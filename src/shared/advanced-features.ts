import type {Platform} from './types';

export type AdvancedFeature = 'cover'|'chapters'|'collection'|'declaration'|'interaction';
export const advancedFeatures: Partial<Record<Platform, {key:AdvancedFeature;name:string;description:string}[]>> = {
  douyin:[
    {key:'cover',name:'封面制作 / 智能封面',description:'编辑横竖封面，查看并选择平台推荐结果'},
    {key:'chapters',name:'视频章节',description:'使用平台章节编辑器，预览并调整章节节点'},
    {key:'collection',name:'添加合集',description:'从当前账号已有合集中选择'},
    {key:'declaration',name:'自主声明',description:'按实际内容选择平台提供的声明'},
    {key:'interaction',name:'可见范围 / 保存权限',description:'设置谁可以看、是否允许保存'},
  ],
  kuaishou:[
    {key:'cover',name:'封面制作 / 智能封面',description:'编辑封面或使用平台智能推荐、PK 封面'},
    {key:'chapters',name:'添加章节',description:'为视频进度条标记节点'},
    {key:'declaration',name:'作者声明',description:'为作品添加内容说明'},
    {key:'interaction',name:'互动 / 可见范围',description:'同框、下载、同城展示及查看权限'},
  ],
  xiaohongshu:[
    {key:'cover',name:'封面设计 / 一键生成',description:'在平台生成并预览封面，选择设计结果'},
    {key:'chapters',name:'智能生成章节',description:'生成后检查章节名称和时间点'},
    {key:'collection',name:'加入合集',description:'选择当前账号的视频合集'},
    {key:'declaration',name:'内容类型声明',description:'按作品实际情况添加内容声明'},
    {key:'interaction',name:'可见范围 / 更多设置',description:'使用当前账号实际提供的更多发布选项'},
  ],
  weixin:[
    {key:'cover',name:'编辑双封面',description:'分别调整个人主页卡片和分享卡片'},
    {key:'collection',name:'添加到合集',description:'选择当前视频号的合集'},
    {key:'declaration',name:'视频标注',description:'选择适合该视频的内容标注'},
    {key:'interaction',name:'位置 / 链接 / 活动',description:'按账号权限设置位置、链接或活动'},
  ],
  baijiahao:[
    {key:'cover',name:'横竖封面 / 智能推荐',description:'预览并调整横竖版封面'},
    {key:'declaration',name:'创作声明',description:'选择符合实际情况的创作声明'},
    {key:'interaction',name:'水印 / 挂载 / 扩展设置',description:'使用当前账号提供的高级发布选项'},
  ],
};
