# -*- coding: utf-8 -*-

# from odoo import models, fields, api


# class leal_redeem(models.Model):
#     _name = 'leal_redeem.leal_redeem'
#     _description = 'leal_redeem.leal_redeem'

#     name = fields.Char()
#     value = fields.Integer()
#     value2 = fields.Float(compute="_value_pc", store=True)
#     description = fields.Text()
#
#     @api.depends('value')
#     def _value_pc(self):
#         for record in self:
#             record.value2 = float(record.value) / 100

