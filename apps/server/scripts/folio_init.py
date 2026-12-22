"""Local first-run wizard. Preserve any user-defined writing instructions."""
import os
import sys
import getpass
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from sqlmodel import Session, select  # noqa: E402
from database import sync_engine  # noqa: E402
from models import User  # noqa: E402
from models.entities import SystemPromptConfig  # noqa: E402
from create_admin import main as create_admin  # noqa: E402

def main():
    with Session(sync_engine) as db:
        needs_user = db.exec(select(User).where(User.is_superuser == True)).first() is None  # noqa: E712
    if needs_user:
        print('首次启动，请创建本机管理员账号。')
        email = input('登录邮箱（仅用作本机账号） ').strip().lower()
        if '@' not in email or '.' not in email.split('@')[-1]:
            raise SystemExit('请填写有效邮箱，再次运行启动文件。')
        pwd = getpass.getpass('密码（至少 12 位，输入不显示） ')
        if not 12 <= len(pwd) or len(pwd.encode())>72 or pwd!=getpass.getpass('请重复密码 '):
            raise SystemExit('两次密码不一致或长度不符合要求。请重新启动。')
        os.environ.update(ZENSTORY_ADMIN_EMAIL=email,ZENSTORY_ADMIN_PASSWORD=pwd)
        if create_admin():
            raise SystemExit(1)
        with Session(sync_engine) as db:
            if not db.exec(select(User).where(User.email==email,User.is_superuser == True)).first():  # noqa: E712
                raise SystemExit('该邮箱已被使用，请重启并换用其他邮箱。')
    with Session(sync_engine) as db:
        for kind,label,form in [('novel','长篇小说','draft'),('short','短篇小说','draft'),('screenplay','剧本','script')]:
            if db.exec(select(SystemPromptConfig).where(SystemPromptConfig.project_type==kind)).first():
                continue
            db.add(SystemPromptConfig(project_type=kind,role_definition=f'你是作者的{label}创作搭档。',capabilities='按需要查阅原稿和相关资料，和作者推敲故事。',writing_guidelines='尊重已确定的事实和作者当下的意图。讨论中的猜想可以自由展开，等作者要求写入时再改稿。',primary_content_type=form))
        db.commit()
    print('折页已就绪。')

if __name__ == '__main__':
    main()
