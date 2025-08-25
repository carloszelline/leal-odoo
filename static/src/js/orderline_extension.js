/** @odoo-module **/
import { PosOrderline } from "@point_of_sale/app/models/pos_order_line";
import { patch } from "@web/core/utils/patch";

// Extender el modelo Orderline para persistir datos de Leal
patch(PosOrderline.prototype, {

    // Sobrescribir export_as_JSON para incluir datos de Leal
    export_as_JSON() {
        const json = super.export_as_JSON();
        if (this.leal_redeem_data) {
            json.leal_redeem_data = JSON.stringify(this.leal_redeem_data);
        }
        return json;
    },

    // Sobrescribir init_from_JSON para restaurar datos de Leal
    init_from_JSON(json) {
        super.init_from_JSON(json);
        if (json.leal_redeem_data) {
            try {
                this.leal_redeem_data = JSON.parse(json.leal_redeem_data);
            } catch (error) {
                console.error("Error parsing leal_redeem_data:", error);
                this.leal_redeem_data = null;
            }
        }
    },

    // Método helper para establecer datos de Leal
    set_leal_redeem_data(data) {
        this.leal_redeem_data = data;
        // Remover trigger que causa el error
    },

    // Método helper para obtener datos de Leal
    get_leal_redeem_data() {
        return this.leal_redeem_data || null;
    }
});
