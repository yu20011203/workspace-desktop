import { Attachments, useDesk } from './common'
import type { Profile as Data } from '../shared/domain'
import { ContactRound, AlignLeft } from 'lucide-react'

export default function Profile() {
  const {
    account: { client: c },
    saveProfile,
  } = useDesk()
  const field = (
    key: Exclude<keyof Data, 'files' | 'projects'>,
    name: string,
    placeholder: string,
    multi = false,
  ) => {
    const attrs = {
      value: (c[key] as string) || '',
      placeholder,
      onChange: (
        e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
      ) => saveProfile({ ...c, [key]: e.target.value }),
      maxLength: multi ? 80000 : 240,
      'aria-label': name,
    }
    return (
      <label className={'property ' + (multi ? 'long' : '')}>
        <span>{name}</span>
        {multi ? <textarea rows={3} {...attrs} /> : <input {...attrs} />}
      </label>
    )
  }
  return (
    <div className="profile">
      <section>
        <h3 className="section-label">
          <ContactRound />
          基本信息
        </h3>
        <div className="properties">
          {field('name', '客户名称', '填写客户名称')}
          {field('code', '客户简称编码', '如 DEMOH / DEMOX（用于自动报价编号）')}
          {field('category', '客户分类', '如 老客户 / 酒店定制')}
          {field('industry', '所属行业', '如 高星级酒店 / 餐饮连锁')}
          {field('contact', '联系人', '填写姓名')}
          {field('phone', '联系方式', '邮箱、WhatsApp、手机或微信')}
          <div className="full">
            {field('tags', '自定义标签', '用逗号分隔多个标签，如 马尔代夫, 活动家具, 固装')}
          </div>
          <div className="full">
            {field('address', '公司地址', '填写国家、城市及详细交付地址')}
          </div>
        </div>
      </section>
      <section>
        <h3 className="section-label">
          <AlignLeft />
          背景与备注
        </h3>
        {field(
          'background',
          '客户背景',
          '记录合作项目背景、偏好材质标准（如阻燃/木皮等级）、常用贸易条款…',
          true,
        )}
        {field('notes', '备注', '补充其他重要跟进信息…', true)}
      </section>
      <section>
        <Attachments
          folder="客户资料"
          paths={c.files}
          set={(files) => saveProfile({ ...c, files })}
        />
      </section>
    </div>
  )
}
