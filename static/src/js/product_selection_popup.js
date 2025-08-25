/** @odoo-module **/

import { Component, useState } from "@odoo/owl";
import { _t } from "@web/core/l10n/translation";
import { usePos } from "@point_of_sale/app/store/pos_hook";
import { useService } from "@web/core/utils/hooks";
import { Dialog } from "@web/core/dialog/dialog";
// import { OTPInputPopup } from "./otp_input_popup";
// FIXME: Validar si se está usando en otra ventana y borrar
// import { DocumentInputPopup } from "./document_input_popup";

export class ProductSelectionPopup extends Component {
    static template = "Plugin_Leal.ProductSelectionPopup";
    static components = { Dialog };
    static defaultProps = {
        confirmText: _t("Seleccionar"),
        cancelText: _t("Cancelar"),
        title: _t("Seleccionar producto"),
        body: _t("Seleccione un producto de la lista:"),
        products: [],
        customer_uid: null,
    };

    setup() {
        super.setup();
        this.pos = usePos();
        this.state = useState({ selectedProduct: null });
        this.lastDocumentNumber = null; // Guardar documento en memoria por transacción
    }

    getPayload() {
        return {
            selectedProduct: this.state.selectedProduct,
        };
    }

    // Método para guardar el documento en memoria
    setLastDocumentNumber(documentNumber) {
        this.lastDocumentNumber = documentNumber;
    }

    // Método para obtener el documento guardado
    getLastDocumentNumber() {
        return this.lastDocumentNumber;
    }

    // Method to find POS product by Leal product code
    getPosProduct(lealProduct) {
        return null;
        const posProduct = this.pos.models['res.product'].find(p => p.barcode === odooCustomer[0].lealProduct.codigo_premio || p.category === odooCustomer[0].lealProduct.codigo_premio)
        // let posProduct = this.pos.db.get_product_by_barcode(lealProduct.codigo_premio);

        // if (!posProduct) {
        //     // If not found by barcode, search by default_code (internal reference)
        //     const allProducts = this.pos.db.get_product_by_category(0);
        //     posProduct = allProducts.find(p =>
        //         p.default_code === lealProduct.codigo_premio
        //         //||
        //         // p.barcode === lealProduct.codigo_premio ||
        //         // p.name.toLowerCase().includes(lealProduct.premio.toLowerCase())
        //     );
        // }

        return posProduct;
    }

    // Method to get product image URL
    getProductImageUrl(lealProduct) {
        return "/Plugin_Leal/static/img/product-placeholder.svg";
        const posProduct = this.getPosProduct(lealProduct);

        if (posProduct && posProduct.id) {
            // Return the Odoo product image URL
            return `/web/image/product.product/${posProduct.id}/image_128`;
        }

        // Fallback to placeholder
        return "/Plugin_Leal/static/img/product-placeholder.svg";
    }

    // Method to check if we should show POS image or placeholder
    shouldShowPosImage(lealProduct) {
        return true;
        const posProduct = this.getPosProduct(lealProduct);
        return posProduct && posProduct.id;
    }

    // Method to check if product has POS image
    // hasProductImage(lealProduct) {
    //     const posProduct = this.getPosProduct(lealProduct);
    //     return posProduct && posProduct.id;
    // }

    // Method to check if product is available (has POS match)
    isProductAvailable(lealProduct) {
        return false
        const posProduct = this.getPosProduct(lealProduct);
        return posProduct && posProduct.id;
    }

    // Method to check if product should be clickable
    isProductClickable(lealProduct) {
        return false;
        return this.isProductAvailable(lealProduct);
    }

    async onSelectProduct(product, user_uid) {
        return;
        if (!this.isProductAvailable(product)) {
            this.env.services.notification.add(
                `El producto "${product.premio}" no está disponible en el POS`,
                { type: 'warning' }
            );
            return;
        }
        this.state.selectedProduct = product;
        const posProduct = this.getPosProduct(product);
        if (!posProduct) {
            this.env.services.notification.add(
                `Producto con SKU ${product.codigo_premio} no encontrado en el POS`,
                { type: 'warning' }
            );
            return;
        }
        // 1. Enviar OTP al cliente
        let commerceData = null;
        this.confirm();
        try {
            const commerce = await this.rpc("/web/dataset/call_kw", {
                model: "leal.user.data",
                method: "search_read",
                args: [[['activo', '=', true]]],
                kwargs: {
                    fields: ['uid_cms', 'id_comercio', 'nombre_comercio', 'id_sucursal', 'tiene_otp'],
                    limit: 1
                }
            });
            commerceData = commerce[0] || null;
        } catch (error) {
            this.env.services.notification.add(
                "No se pudo obtener la información del comercio para la redención Leal",
                { type: 'warning' }
            );
            return;
        }
        const data = {
            id_comercio: product.id_comercio,
            id_externo: String(this.pos.config.id),
            uid_cms: commerceData.uid_cms,
            uid: user_uid,
            id_premio: product.id_premio,
            codigo_premio: product.codigo_premio,
        };
        let lealRedeemArray = [];
        try {
            lealRedeemArray = JSON.parse(localStorage.getItem("_leal_redeem_data")) || [];
            if (!Array.isArray(lealRedeemArray)) lealRedeemArray = [];
        } catch (e) {
            lealRedeemArray = [];
        }
        lealRedeemArray.push(data);
        localStorage.setItem("_leal_redeem_data", JSON.stringify(data));
        if (commerceData.tiene_otp ?? false) {
            try {
                const responseOtp = await this.rpc("/web/dataset/call_kw", {
                    model: "leal.api.settings",
                    method: "send_otp_to_customer",
                    args: [data],
                    kwargs: {}
                });
                if (responseOtp['code'] !== 100) {
                    this.env.services.notification.add(
                        `No fue posible enviar el OTP: ${responseOtp.message || 'Error desconocido'}`,
                        { type: 'danger' }
                    );
                    return;
                }
            } catch (error) {
                this.env.services.notification.add(
                    "Error al enviar el OTP al cliente",
                    { type: 'danger' }
                );
                return;
            }
            // 2. Mostrar popup para ingresar OTP
            const { confirmed, payload } = await this.env.services.dialog.add(OTPInputPopup, {
                title: _t("Ingresa código de validación"),
                body: _t("Confirma la redención con el código OTP"),
                confirmText: _t("Validár código"),
                resendText: _t("Reenviar"),
                cancelText: _t("Cancelar")
            });
            if (!confirmed || !payload?.inputValue) {
                this.env.services.notification.add(
                    "Código OTP requerido para completar la redención Leal",
                    { type: 'warning' }
                );
                return;
            }
            await this.addProductToOrder(posProduct, user_uid, payload.inputValue);

        }
        else {
            await this.addProductToOrder(posProduct, user_uid, null);
        }
        this.confirm();
        this.env.services.notification.add(
            `Producto ${posProduct.display_name} agregado con descuento del 100% por redención de puntos Leal`,
            { type: 'success' }
        );

    }

    async addProductToOrder(posProduct, user_uid, otp_value) {
        return;
        try {
            const order = this.env.services.pos.get_order();
            order.add_product(posProduct, {
                quantity: 1,
                merge: false,
            });
            const selectedLine = order.get_selected_orderline();
            if (selectedLine) {
                selectedLine.set_unit_price(0);
                selectedLine.set_discount(100);
                const lealRedemptionData = {
                    "id_comercio": this.state.selectedProduct.id_comercio,
                    "id_sucursal": null,
                    "uid_customer": user_uid,
                    "id_premio": this.state.selectedProduct.id_premio,
                    "codigo_premio": this.state.selectedProduct.codigo_premio,
                    "otp_value": otp_value,
                    "redimido": false,
                };
                selectedLine.set_leal_redeem_data(lealRedemptionData);
            }
            // Notificación eliminada aquí para evitar duplicados
        } catch (error) {
            this.env.services.notification.add(
                'Error al agregar el producto a la orden',
                { type: 'danger' }
            );
        }
    }
}